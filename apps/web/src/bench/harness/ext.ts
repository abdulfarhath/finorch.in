/**
 * CORE2-0 bench: the fake extension. It speaks apps/extension/CONTRACT.md §3 (the app's `start` message) and §4
 * (WebSocket frames) with the REAL gateway: its socket is attached with `attachSocket` (S4), so every frame it sends
 * goes through the gateway's `receive` (JSON, zClientFrame, run id, seq) and every frame it gets was built by the
 * server (`sendToRun`: zServerFrame + seq). It mirrors the worker (apps/extension/src/background.ts) where the
 * owner's flows depend on it:
 *   - start: a `start_url` opens a NEW tab (the run tab); no start_url = the allowed tab used last (pickTab);
 *   - one run at a time: a start for another run moves the extension to it (the old socket closes);
 *   - `do`: refused with `gate` / `human_step` / `paused` while held (no snapshot); OPEN checks the allow-list;
 *     every act answers `result` (+ `check`) and then a fresh `snapshot`; a refused gate control opens the gate;
 *   - the gate detector on every snapshot (training: not SUBMIT, the server asks "Click Send?");
 *   - approve_click (J3), secret_fill (J4), stuck, gate, gate_closed, focus_tab, progress;
 *   - CORE2-5 A4 / D-rev20 tab pin (the worker's pure tab-pin.ts): the app start's `tab_id` (pin) / `tab_origin` /
 *     `tab_hint`, the WS start's `tab_id` / `tab_origin`; every snapshot carries its `tab_id`; a pinned run acts only
 *     in its pinned tab and answers `tab_gone` when it has none (never another tab).
 * Every frame in and out is logged; each `progress` frame is logged WITH the page state at that moment (the
 * invariant I3 reads it). Every outgoing frame is checked against `zClientFrame` first (contract.bench.ts).
 */
import { allowedWithRefetch } from "../../../../extension/src/allow-check.ts";
import { withPressId } from "../../../../extension/src/press-id";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import type { WebSocket } from "ws";
import { PROTOCOL_VERSION, clampMs, factVersion, zClientFrame, zServerFrame, type ApproveTarget, type ExtHello, type ClientFrame, type HandoverKind, type ServerFrame } from "@orchesh/shared";
import type { DomLike } from "@orchesh/snapshot";
import { relayExtract } from "../../../../extension/src/extract-relay";
import { runExtractMessage, zExtractRequest } from "../../../../extension/src/page/extract-run";
import { attachSocket } from "@/lib/ws/gateway";
import { tick, type Browser, type Tab } from "./browser";
import { fakeShot, realShot, type ShotMode } from "./shot";
import { approvedClick, execAct, expectCheck, look, secretFill, type BenchFile, type Look } from "./exec";
import type { Check } from "@orchesh/shared";
import { needsNavigate, noTabFailure, pinnedTab, startTab, useThisTab } from "../../../../extension/src/tab-pin";
import { landedThenLeft } from "../../../../extension/src/act-reply";
import { dialogDecision, dialogNote, MAX_DIALOGS } from "../../../../extension/src/site-dialog";
import type { SiteDialog, SiteDialogKind } from "@orchesh/shared";

/** Every `result.failure` this fake can send (contract.bench.ts checks them against CONTRACT.md §5.3). */
export const FAILURE_CODES = [
  "gate", "human_step", "paused", "invalid_act", "open_bad_url", "open_not_allowed", "no_page", "stale_target", "no_match", "no_effect", "not_typed",
  "tab_gone", "file_unavailable", "snapshot_failed", "dialog",
] as const;

export type ExtStartMsg = {
  run_id: string; mode: "training" | "replay" | "demo" | "prepare"; start_url?: string; title?: string; who?: string;
  tab_id?: number; tab_origin?: string; tab_hint?: number; use_tab?: true;
};
type Phase = "running" | "stuck" | "paused" | "taken_over";

export interface ActLog { runId: string; tabId: number | undefined; url: string; op: string; label?: string; role?: string; reply: string; at: number }
export interface ProgressLog { runId: string; frame: Extract<ServerFrame, { t: "progress" }>; page: Record<string, unknown> | null; at: number }

/** A jsdom window that was closed (its document is gone: its methods throw). */
function windowGone(tab: Tab): boolean {
  try { tab.window.getSelection(); return false; } catch { return true; }
}

/** Never-stuck: the value-free identity of an act (op, target id, host + path; never a query or a value). */
export function actKey(act: unknown): string {
  const a = (act ?? {}) as { op?: unknown; target_id?: unknown; url?: unknown };
  const u = typeof a.url === "string" && URL.canParse(a.url) ? new URL(a.url) : undefined;
  return `${String(a.op)}|${typeof a.target_id === "number" ? a.target_id : ""}|${u ? u.host + u.pathname : ""}`;
}

/** A `ws`-like socket: the gateway calls on / send / close / terminate and reads readyState / OPEN. */
class FakeSocket extends EventEmitter {
  readonly OPEN = 1;
  readyState = 1;
  constructor(private readonly onFrame: (raw: string) => void, private readonly onClose: (code: number) => void) {
    super();
  }
  send(data: string): void {
    if (this.readyState !== this.OPEN) return;
    this.onFrame(data);
  }
  close(code = 1000): void {
    if (this.readyState !== this.OPEN) return;
    this.readyState = 3;
    this.emit("close", code);
    this.onClose(code);
  }
  terminate(): void {
    this.close(1006);
  }
  /** Extension -> server. */
  push(frame: unknown): void {
    if (this.readyState === this.OPEN) this.emit("message", Buffer.from(JSON.stringify(frame)), false);
  }
}


export class FakeExtension {
  readonly framesIn: { runId: string; frame: ServerFrame; raw: Record<string, unknown> }[] = [];
  /**
   * A4: what this extension says in its `hello` (the first frame of every socket). Default: this repo's protocol, an
   * unknown commit. A scenario sets another protocol / build, or null = no hello at all (a build from before A4).
   */
  helloAs: ExtHello | null = { protocol: PROTOCOL_VERSION, build: "nogit@1207-000000" };
  /** Q6 bench hook: send a masked screenshot with the snapshot of a look that asks for one (`shot_ids`), built in this mode. */
  shotMode?: ShotMode;
  /** L3 bench hook: runs once, on the next look that asks for a screenshot, before the page is read (the page moves under the look). */
  moveOnLook?: (tab: Tab) => void;
  /** Q6: the screenshot frames this fake sent (png omitted), and the last request it answered. */
  readonly shotsSent: { mode: ShotMode; ids: number[]; asked: number[]; /** ids of the snapshot's dynamic text (shape only, no label) at that look */ dyn: number[]; rects: number[][]; png: string }[] = [];
  private shotReq?: { ids: number[]; sig: string };
  readonly framesOut: { runId: string; frame: ClientFrame; ok: boolean }[] = [];
  readonly acts: ActLog[] = [];
  /**
   * Feature #8: how this extension fetches an UPLOAD act's file (the real one GETs /api/extension/runs/:run/files/:key
   * with the device token; a scenario sets this to call that route). undefined = `file_unavailable`.
   */
  fetchFile?: (runId: string, key: string) => Promise<BenchFile | undefined>;
  /** Feature #8: a bench hook after a successful CLICK (a scenario simulates the site's download here). */
  afterClick?: (runId: string, el: Element) => Promise<void>;
  /** fix7: a bench hook that edits the `check` of a result (the page's own error, as the real extension would report it). */
  patchCheck?: (check: Check, el: Element | undefined) => void;
  /** Feature #8: every file the page received (never the bytes: name, size, mime, sha256 only). */
  readonly uploads: { runId: string; key: string; name: string; size: number; mime: string; sha256: string }[] = [];
  /** L2: every WAIT the server sent (the learned wait is one long WAIT, a probe is a ladder of short ones). */
  readonly waits: { runId: string; ms: number }[] = [];
  /** Bench hook (D-core3-b5b): every OPEN `do` is answered with this failure (e.g. open_not_granted). */
  refuseOpen?: { failure: "open_not_granted" | "open_not_allowed" | "invalid_act" | "aborted"; match: RegExp };
  readonly progress: ProgressLog[] = [];
  /** Contract breaks the fake saw (server frame schema / seq): contract.bench.ts asserts none. */
  readonly violations: string[] = [];
  /** A4 (background.ts startOpened): runs whose start page this browser opened once. */
  private readonly startOpened = new Set<string>();
  /** Tab id of each run (the tab the run acted on last). */
  readonly runTabs = new Map<string, number>();

  runId: string | null = null;
  private mode: ExtStartMsg["mode"] | undefined;
  private socket: FakeSocket | null = null;
  private inSeq = 0;
  private outSeq = 0;
  private runTab: number | undefined;
  /** CORE2-5 A4: the run is pinned to `runTab` (the server's runs.tab_id); `pinOrigin` = its site (D-rev20). */
  private pinned = false;
  private pinOrigin: string | undefined;
  private lastLook: Look | undefined;
  gate: HandoverKind | null = null;
  /** Bench only: a snapshot of a tab this returns true for is sent WITHOUT `host` (the host is unknown, as when the extension cannot read the tab's URL). */
  omitHostWhen?: (tab: Tab) => boolean;
  /** Bench only: the host the snapshot of a tab reports instead of the served one (a page that says it is on another host; undefined = the real one). */
  hostOverride?: (tab: Tab) => string | undefined;
  /** D-rev24 (1): the last user press sent (its press id included), for `resendLastPress`. */
  private lastPress: Record<string, unknown> | null = null;
  /** D-core2-2d: the server's approve gate id (`gate` frame with `approve`): the panel's main button is [Yes]. */
  approveGate: string | null = null;
  phase: Phase = "running";
  private queue: Promise<void> = Promise.resolve();
  pending = 0;
  /**
   * Fix allow-loop: the allow-list is cached exactly like background.ts loadAllowlist(): read at a start, kept in memory,
   * dropped on a start / pair / permission / `allowlist_changed` frame and on a miss in checkUrl (refetch once). Never
   * read fresh per call: that hid the live loop (run 01a25c98). `allowFetches` counts the reads (a test reads it).
   */
  private cache: Promise<string[]> | null = null;
  allowFetches = 0;
  /** `do` frames with op OPEN the extension received (a loop shows here even when every one is refused: no act is logged). */
  doOpens = 0;
  /** Run 4: OPENs with `back` that took the run's own away tab back to its site. */
  backOpens = 0;
  /** Never-stuck: every `do` frame received (op + a value-free key: op, target id, host + path), refused ones too. */
  readonly doFrames: { runId: string; op: string; key: string; page: string }[] = [];
  /** Never-stuck bench hook: called as each `do` arrives (its op, the run's count of `do` frames so far). */
  beforeDo?: (op: string, n: number) => void;
  /** Never-stuck fault: a `do` whose op matches drops the socket before it runs (the worker reconnects, 4001). */
  dropOnDo?: RegExp;
  /** Never-stuck fault: a `do` whose op matches is never answered (the socket stays open). */
  muteDo?: RegExp;
  /**
   * Live run 10 (weather-hyderabad) bench hook: the next looks (`do` WAIT) that this returns true for answer `snapshot_failed`
   * (background.ts snapshotTab: the tab still loading after its 15 s wait, as weather.com's ads keep it), with no snapshot.
   */
  failLook?: (look: { shot: boolean; n: number }) => boolean;
  /** Looks answered `snapshot_failed` by `failLook`. */
  failedLooks = 0;
  /**
   * Live run 12 (wiki-open-l3) bench hook: an act whose page navigated under it (a search Enter) loses its reply, as Chrome closes
   * the message channel when the page unloads before the content script answers. The worker's answer is then the REAL
   * `landedThenLeft` (apps/extension/src/act-reply.ts): landed when the tab's address moved, else `no_page`.
   */
  replyLostOnLeave = false;
  /** Acts whose reply `replyLostOnLeave` dropped. */
  lostReplies = 0;
  /** Never-stuck fault: an extension build that ignores `state_changed` phase (the pre-fix worker): its paused copy stays. */
  ignorePhase = false;
  /**
   * Bench only: an extension that never learns a rule written mid-run (the pre-fix build, or a worker that missed every
   * refresh): once the list is loaded it is never dropped. BENCH_EXT_STALE=1 sets it for a whole run (mutation proof).
   */
  stale = process.env.BENCH_EXT_STALE === "1";
  /** Bench only: the page's static text set (text hashes) the snapshot uses, as the real extension gets it from the server (unset: none). */
  statics?: ReadonlySet<string>;

  constructor(
    private readonly browser: Browser,
    private readonly who: { userId: string; deviceId: string },
    private readonly fetchAllowed: () => Promise<string[]>,
    private readonly probe: (tab: Tab | undefined) => Record<string, unknown> | null,
  ) {}

  private async allowed(): Promise<string[]> {
    const hosts = await (this.cache ??= this.fetchAllowed().then((h) => { this.allowFetches++; return h; }));
    // TIMING ONLY: the read before the cache cost one DB query per call, and scenarios (replay-walks-loop, side-task-values-isolated)
    // race the extension against the server at that pace. The query still runs; its answer is dropped: the cache decides.
    await this.fetchAllowed();
    return hosts;
  }

  /** background.ts: pair / permissions.onAdded / a start drop the cache (the next read fetches). */
  refreshAllowlist(): void {
    if (this.stale && this.cache) return;
    this.cache = null;
  }

  // ── app page -> extension (CONTRACT §3) ───────────────────────────────────────────────────────────────────

  /** The app's `start` message. Returns the extension's reply. */
  async start(m: ExtStartMsg): Promise<{ ok: true } | { ok: false; error: string; detail?: string }> {
    return this.queued(async () => {
      this.refreshAllowlist(); // background.ts startV3: allowlist = null at every start
      const hosts = await this.allowed();
      // CORE2-5 phase 2 [use this tab] (background.ts startV3): re-pin to the allowed tab in front, then a fresh snapshot.
      if (m.use_tab) {
        const p = useThisTab(this.browser.liveTabs().map((t) => ({ id: t.id, url: t.url, lastAccessed: t.lastAccessed })), (u) => this.isAllowed(u, hosts), m.tab_origin);
        if (!p) return { ok: false as const, error: "no_tab", detail: hosts.join(", ") };
        const t = this.browser.tab(p.tab)!;
        if (m.start_url && needsNavigate(t.url, m.start_url)) await this.browser.load(t, m.start_url, "GET", new URLSearchParams());
        const open = this.runId === m.run_id && this.socket?.readyState === 1;
        if (open) { this.runTab = p.tab; this.runTabs.set(m.run_id, p.tab); } else this.switchTo(m.run_id, m.mode, p.tab);
        this.pinned = true;
        this.pinOrigin = p.origin;
        if (open) await this.sendFresh();
        return { ok: true as const };
      }
      if (this.runId === m.run_id && this.socket?.readyState === 1) return { ok: true as const };
      let tab: number | undefined;
      // CORE2-5 A4 (background.ts startV3 + tab-pin.ts startTab): the pin (that tab only, else tab_gone), else the
      // chat's kept tab (hint), else the old way.
      const pick = m.tab_id !== undefined || m.tab_hint !== undefined
        ? startTab({
          pin: m.tab_id, origin: m.tab_origin, hint: m.tab_hint, hasStartUrl: !!m.start_url, allowed: (u) => this.isAllowed(u, hosts),
          tabs: this.browser.liveTabs().map((t) => ({ id: t.id, url: t.url, lastAccessed: t.lastAccessed })),
        })
        : null;
      if (pick && "gone" in pick) return { ok: false as const, error: "tab_gone" };
      // A4: this run's start page was opened before (a retry, a resume of a parked run): the allowed tab used last.
      const reuse = pick && "tab" in pick ? undefined : m.start_url && this.startOpened.has(m.run_id) ? this.pickTab(undefined, hosts) : undefined;
      if (pick && "tab" in pick) {
        tab = pick.tab;
        const t = this.browser.tab(tab)!;
        if (pick.navigate && m.start_url && needsNavigate(t.url, m.start_url)) {
          const u = this.checkUrl(m.start_url, hosts);
          if (!u.ok) return { ok: false as const, error: u.failure === "open_not_allowed" ? "not_allowed_url" : "bad_url", detail: u.host };
          this.startOpened.add(m.run_id);
          await this.browser.load(t, m.start_url, "GET", new URLSearchParams());
        }
      } else if (reuse !== undefined) tab = reuse;
      else if (m.start_url) {
        const u = this.checkUrl(m.start_url, hosts);
        if (!u.ok) return { ok: false as const, error: u.failure === "open_not_allowed" ? "not_allowed_url" : "bad_url", detail: u.host };
        this.startOpened.add(m.run_id);
        tab = (await this.browser.open(m.start_url)).id;
      } else {
        tab = this.pickTab(undefined, hosts);
        if (tab === undefined && m.mode !== "training") return { ok: false as const, error: "no_tab", detail: hosts.join(", ") };
      }
      this.switchTo(m.run_id, m.mode, tab);
      if (m.tab_id !== undefined) {
        this.pinned = true;
        this.pinOrigin = m.tab_origin;
      }
      return { ok: true as const };
    });
  }

  private switchTo(runId: string, mode: ExtStartMsg["mode"], tab: number | undefined): void {
    if (this.runId !== runId) {
      this.socket?.close(1000);
      this.gate = null;
      this.phase = "running";
      this.lastLook = undefined;
      this.pinned = false;
      this.pinOrigin = undefined;
    }
    this.runId = runId;
    this.mode = mode;
    this.runTab = tab;
    if (tab !== undefined) this.runTabs.set(runId, tab);
    this.connect();
  }

  private connect(): void {
    const runId = this.runId!;
    this.inSeq = 0;
    this.outSeq = 0;
    const sock: FakeSocket = new FakeSocket(
      (raw) => this.receive(runId, sock, raw),
      (code) => { if (this.socket === sock) this.closed(runId, code); },
    );
    this.socket = sock;
    attachSocket(sock as unknown as WebSocket, { run_id: runId, user_id: this.who.userId, ext_session_id: this.who.deviceId, jti: crypto.randomUUID(), exp: 0 }, this.mode === "demo" ? "demo" : this.mode!);
    if (this.helloAs) this.send({ t: "hello", ...this.helloAs });
  }

  private closed(runId: string, code: number): void {
    this.socket = null;
    if (code === 4001 && this.runId === runId) {
      void this.queued(async () => { if (this.runId === runId && !this.socket) this.connect(); }); // a new JWT and reconnect
      return;
    }
    if ((code === 1000 || code === 4004) && this.runId === runId) {
      this.runId = null;
      this.gate = null;
      this.phase = "running";
    }
  }

  // ── frames ───────────────────────────────────────────────────────────────────────────────────────────────

  private queued<T>(job: () => Promise<T>): Promise<T> {
    this.pending++;
    const p = this.queue.then(job);
    this.queue = p.then(() => undefined, (e: unknown) => { this.violations.push(`ext job failed: ${e instanceof Error ? e.stack : String(e)}`); });
    return p.finally(() => { this.pending--; });
  }

  private send(raw: Record<string, unknown>): void {
    const sock = this.socket;
    if (!sock || !this.runId) return;
    // D-rev24 (1): as the worker's sendDurable: a user press gets its press id once (an outbox resend keeps it).
    const frame = withPressId(raw as { t: string });
    if ("press_id" in frame) this.lastPress = frame;
    const full = { ...frame, run_id: this.runId, seq: ++this.outSeq };
    const ok = zClientFrame.safeParse(full).success;
    if (!ok) this.violations.push(`client frame fails zClientFrame: ${JSON.stringify(full).slice(0, 300)}`);
    this.framesOut.push({ runId: this.runId, frame: full as ClientFrame, ok });
    sock.push(full);
  }

  private receive(runId: string, sock: FakeSocket, data: string): void {
    const raw = JSON.parse(data) as Record<string, unknown>;
    const p = zServerFrame.safeParse(raw);
    if (!p.success) {
      this.violations.push(`server frame fails zServerFrame: ${data.slice(0, 200)}`);
      return;
    }
    const f = p.data;
    if (f.seq <= this.inSeq || f.run_id !== runId) {
      this.violations.push(`server frame out of order: seq ${f.seq} after ${this.inSeq}`);
      sock.close(4400);
      return;
    }
    this.inSeq = f.seq;
    this.framesIn.push({ runId, frame: f, raw: { ...raw, ...(raw.value !== undefined ? { value: "(value)" } : {}) } });
    if (f.t === "progress") {
      this.progress.push({ runId, frame: f, page: this.probe(this.tabOf()), at: tick() });
      return;
    }
    const value = typeof raw.value === "string" ? raw.value : undefined;
    void this.queued(() => this.handle(runId, f, raw, value));
  }

  private tabOf(): Tab | undefined {
    return this.runTab === undefined ? undefined : this.browser.tab(this.runTab);
  }

  private async handle(runId: string, f: ServerFrame, raw: Record<string, unknown>, value: string | undefined): Promise<void> {
    if (runId !== this.runId) return;
    switch (f.t) {
      case "start": {
        this.mode = f.mode;
        // CORE2-5 A4: the server's pin wins; a pinned run never opens its start page in another tab (D-rev20).
        if (f.tab_id !== undefined) {
          this.runTab = f.tab_id;
          this.pinned = true;
          this.pinOrigin = f.tab_origin;
          if (!(await this.findRunTab())) {
            const away = await this.awayHostNow();
            this.send(away ? { t: "result", ok: false, failure: "away", host: away } as never : { t: "result", ok: false, failure: "tab_gone" });
          }
          return;
        }
        if (f.start_url && this.tabOf() === undefined && !this.startOpened.has(runId)) {
          this.startOpened.add(runId);
          const u = await this.checkUrlFresh(f.start_url);
          if (!u.ok) return this.send({ t: "result", ok: false, failure: u.failure });
          const tab = await this.browser.open(f.start_url);
          this.runTab = tab.id;
          this.runTabs.set(runId, tab.id);
          await this.sendFresh();
        }
        return;
      }
      case "do": return this.runDo(f, raw, value);
      case "extract":
        // Test hook: the socket drops while the server waits for this call (no reply), then the worker reconnects.
        if (this.dropOnExtract && (this.dropOnExtract === "any" || this.dropOnExtract === f.op)) { this.dropOnExtract = undefined; this.extractDrops++; this.socket?.close(4001); return; }
        if (this.dropPlan && this.dropPlan.op === f.op) {
          const n = (this.extractSeen[f.op] = (this.extractSeen[f.op] ?? 0) + 1);
          if (n > this.dropPlan.after && this.dropPlan.times > 0) { this.dropPlan.times--; this.extractDrops++; this.socket?.close(4001); return; }
        }
        return this.runExtract(f);
      case "gate":
        this.phase = this.phase === "stuck" ? "running" : this.phase;
        this.gate = f.gate;
        if (f.approve && f.gate_id) this.approveGate = f.gate_id;
        return;
      case "gate_closed": {
        if (this.phase === "stuck") this.phase = "running";
        this.gate = null;
        this.approveGate = null;
        return;
      }
      case "stuck":
        this.phase = "stuck";
        return;
      case "allowlist_changed":
        this.refreshAllowlist();
        return;
      case "state_changed":
        // Never-stuck (background.ts): drop the old copy of each fact the server names.
        if (f.facts.includes("allowlist")) this.refreshAllowlist();
        if (f.facts.includes("phase") && f.phase === "running" && !this.ignorePhase) this.phase = "running";
        return;
      case "focus_tab": {
        const t = this.tabOf();
        if (t) this.browser.focus(t);
        return;
      }
      case "approve_click": {
        const t = this.tabOf();
        // D-stop (login by code): code's Login press is for the open LOGIN gate (background.ts onApproveClick), never a SUBMIT one.
        const kind = f.login === true ? "LOGIN" : "SUBMIT";
        if (this.gate !== kind || !t) return this.send({ t: "approved", ok: false, failure: this.gate !== kind ? "no_gate" : "no_page" });
        const started = tick();
        this.watchBoxes(t, true); // D-dialog1: the approved press's box is covered by the user's Yes
        const r = await approvedClick(t, f.target as ApproveTarget, f.page_sig, f.login === true);
        this.acts.push({ runId, tabId: t.id, url: t.url, op: "APPROVED_CLICK", label: f.target.label, role: f.target.role, reply: r.ok ? "ok" : r.failure, at: started });
        if (!r.ok) return this.send({ t: "approved", ok: false, failure: r.failure, ...this.takeBoxes() });
        this.send({ t: "approved", ok: true, ...this.takeBoxes() });
        return this.continueGate(true);
      }
      case "secret_fill": {
        const t = this.tabOf();
        const ok = !!t && !!value && (this.gate === "LOGIN" || this.gate === "CAPTCHA") && (await secretFill(t, f.host, f.page_sig, value));
        this.acts.push({ runId, tabId: t?.id, url: t?.url ?? "", op: "SECRET_FILL", reply: ok ? "ok" : "refused", at: tick() });
        return this.send({ t: "secret_filled", ok });
      }
      case "user_control":
        // Panel feature 6 (background.ts): the user took control in the app: every act is refused until a hand back.
        if (f.on) this.phase = "taken_over";
        else if (this.phase === "taken_over") this.phase = "running";
        return;
      case "abort_step":
      case "progress":
        return;
    }
  }

  /** background.ts checkUrl: the same helper (allow-check.ts): a host miss drops the cache and reads the list once more. */
  private async checkUrlFresh(url: string): Promise<ReturnType<FakeExtension["checkUrl"]> & { hosts: string[] }> {
    const bad = this.checkUrl(url, ["*"]); // the URL's own shape first (a host miss is decided below)
    if (!bad.ok && bad.failure === "open_bad_url") return { ...bad, hosts: await this.allowed() };
    const seen = await allowedWithRefetch(url, () => this.allowed(), () => this.refreshAllowlist(), (u, h) => this.isAllowed(u, h));
    return { ...this.checkUrl(url, seen.hosts), hosts: seen.hosts };
  }

  private checkUrl(url: string, hosts: string[]): { ok: true } | { ok: false; failure: "open_bad_url" | "open_not_allowed"; host?: string } {
    if (!URL.canParse(url)) return { ok: false, failure: "open_bad_url" };
    const u = new URL(url);
    if (u.username || u.password || !(u.protocol === "https:" || (u.protocol === "http:" && u.hostname === "localhost"))) return { ok: false, failure: "open_bad_url" };
    if (!hosts.includes(u.hostname)) return { ok: false, failure: "open_not_allowed", host: u.hostname };
    return { ok: true };
  }

  private isAllowed(url: string | undefined, hosts: string[]): boolean {
    return !!url && URL.canParse(url) && hosts.includes(new URL(url).hostname);
  }

  /** background.ts pickTab: the run's own tab while it is on an allowed host, else the allowed tab used last. */
  private pickTab(prefer: number | undefined, hosts: string[]): number | undefined {
    const ok = (t: Tab) => URL.canParse(t.url) && hosts.includes(new URL(t.url).hostname);
    const own = prefer === undefined ? undefined : this.browser.tab(prefer);
    if (own && ok(own)) return prefer;
    return this.browser.liveTabs().filter(ok).sort((a, b) => b.lastAccessed - a.lastAccessed)[0]?.id;
  }

  private async findRunTab(): Promise<Tab | undefined> {
    const hosts = await this.allowed();
    if (this.pinned && this.runTab !== undefined) {
      // CORE2-5 A4: a pinned run acts only in its pinned tab (closed or left the site = no tab, never re-picked).
      const t = this.browser.tab(this.runTab);
      const id = pinnedTab(this.runTab, t ? { id: t.id, url: t.url } : null, (u) => this.isAllowed(u, hosts), this.pinOrigin);
      return id === undefined ? undefined : this.browser.tab(id);
    }
    const id = this.pickTab(this.runTab, hosts);
    this.runTab = id;
    if (id !== undefined && this.runId) this.runTabs.set(this.runId, id);
    return id === undefined ? undefined : this.browser.tab(id);
  }

  /** background.ts awayHost: the run tab's host when the tab left the allowed sites (the site redirected it, a sign-in page). */
  private async awayHostNow(): Promise<string | undefined> {
    const id = this.runTab ?? (this.runId ? this.runTabs.get(this.runId) : undefined); // findRunTab clears runTab when no allowed tab is left
    const t = id === undefined ? undefined : this.browser.tab(id);
    if (!t || !URL.canParse(t.url)) return undefined;
    const host = new URL(t.url).hostname;
    return (await this.allowed()).includes(host) ? undefined : host;
  }

  /** D-dialog1: the site boxes this act opened (the worker's site-dialog.ts decision, on the jsdom page). */
  private boxes: SiteDialog[] = [];
  /** D-dialog1: a prompt was left for the user during this act (the real page would be frozen: no snapshot). */
  private boxPrompt = false;
  /** Every box the fake saw, with its verdict (for the bench's checks; never the message). */
  readonly boxLog: { kind: string; verdict: string }[] = [];

  /**
   * D-dialog1: background.ts + site-dialog.ts on a jsdom page. jsdom has no native boxes, so window.alert / confirm /
   * prompt are replaced for this act: the REAL `dialogDecision` decides (run tab, held, time since the act); OK on
   * accept (confirm returns true), a prompt is left for the user (the act answers `dialog`), anything else is the box
   * nobody pressed (confirm false). `approving` = the approved click (the user's Yes covers its box).
   */
  private watchBoxes(tab: Tab, approving: boolean): void {
    const at = Date.now();
    this.boxes = [];
    this.boxPrompt = false;
    const w = tab.window as unknown as Record<string, unknown>;
    const box = (kind: SiteDialogKind) => (message?: unknown) => {
      const v = dialogDecision({ kind, runTab: true, held: approving || this.held() !== undefined, approving, sinceActMs: Date.now() - at });
      this.boxLog.push({ kind, verdict: v });
      if (v !== "leave" && this.boxes.length < MAX_DIALOGS) this.boxes.push(dialogNote(kind, message, v === "accept" ? "finorca" : "user"));
      if (v === "user") this.boxPrompt = true;
      if (kind === "confirm") return v === "accept";
      return kind === "prompt" ? null : undefined;
    };
    w.alert = box("alert");
    w.confirm = box("confirm");
    w.prompt = box("prompt");
  }
  private takeBoxes(): { dialogs?: SiteDialog[] } {
    const b = this.boxes;
    this.boxes = [];
    return b.length ? { dialogs: b } : {};
  }

  private held(): string | undefined {
    if (this.gate) return "gate";
    if (this.phase === "stuck") return "human_step";
    if (this.phase === "paused") return "paused";
    if (this.phase === "taken_over") return "taken_over";
    return undefined;
  }

  private async runDo(f: Extract<ServerFrame, { t: "do" }>, raw: Record<string, unknown>, value: string | undefined): Promise<void> {
    const runId = this.runId!;
    const t0 = Date.now();
    const op = (f.act as { op?: string }).op ?? "";
    this.doFrames.push({ runId, op, key: actKey(f.act), page: this.lastLook?.snapshot.page_sig ?? "" });
    this.beforeDo?.(op, this.doFrames.filter((d) => d.runId === runId).length);
    // Never-stuck faults (bench only): the socket drops on this act before it runs (and the worker reconnects), or the
    // act is never answered (a lost reply on an open socket).
    if (this.dropOnDo?.test(op)) { this.socket?.close(4001); return; }
    if (this.muteDo?.test(op)) return;
    const held = this.held();
    if (held) return this.send({ t: "result", ok: false, failure: held });
    // `act` is a loose object in zServerFrame (CONTRACT §5.1 checks it in the page); the executor checks its fields.
    const act = f.act as { op: string; target_id?: number; url?: string; option?: string; submit?: boolean; file?: string };
    this.shotReq = Array.isArray(raw.shot_ids) && typeof raw.shot_sig === "string" ? { ids: raw.shot_ids as number[], sig: raw.shot_sig } : undefined;
    const prepare = this.mode === "prepare" || this.mode === "demo";
    if (prepare && act.op !== "WAIT") return this.send({ t: "result", ok: false, failure: "invalid_act" });
    let tab = await this.findRunTab();
    const before = tab && this.lastLook?.tabId === tab.id && this.lastLook.epoch === raw.epoch ? this.lastLook : undefined;
    let failure: string | undefined;
    let acted: Element | undefined;
    // D-rev20 (background.ts noTabFailure): a pinned run with no tab never opens or picks another one. D-rev23: a run
    // that had a tab (the view remembers it) and finds no allowed tab at all answers `tab_gone` too.
    let back: Tab | undefined;
    if (!tab) {
      const away = await this.awayHostNow();
      const why = noTabFailure({ pinned: this.pinned, away, open: act.op === "OPEN", hadTab: this.runTabs.has(runId), back: raw.back === true });
      if (why === "away") return this.send({ t: "result", ok: false, failure: "away", ...(away ? { host: away } : {}) } as never);
      if (why === "tab_gone") return this.send({ t: "result", ok: false, failure: "tab_gone" });
      // Run 4 (background.ts `back`): the run's own away tab is taken back to the allowed URL of this OPEN.
      const had = this.runTab ?? this.runTabs.get(runId);
      if (raw.back === true && away !== undefined && act.op === "OPEN" && had !== undefined) back = this.browser.tab(had);
    }
    if (act.op === "OPEN") {
      this.doOpens++;
      if (this.refuseOpen?.match.test(act.url ?? "")) return this.send({ t: "result", ok: false, failure: this.refuseOpen.failure }); // a bench hook: the browser refuses an OPEN (not granted, ...)
      const u = await this.checkUrlFresh(act.url ?? "");
      const hosts = u.hosts;
      // Never-stuck (background.ts): an open_not_allowed refusal names the version of the list copy that decided it.
      if (!u.ok) return this.send({ t: "result", ok: false, failure: u.failure, ...(u.failure === "open_not_allowed" ? { ver: factVersion(hosts) } : {}) });
      const started = tick();
      if (tab && hosts.includes(tab.window.location.hostname)) await this.browser.load(tab, act.url!, "GET", new URLSearchParams());
      else if (back) {
        this.backOpens++;
        tab = back;
        await this.browser.load(tab, act.url!, "GET", new URLSearchParams());
        this.runTab = tab.id;
        this.runTabs.set(runId, tab.id);
      } else {
        tab = await this.browser.open(act.url!);
        this.runTab = tab.id;
        this.runTabs.set(runId, tab.id);
      }
      await tab.settle();
      this.acts.push({ runId, tabId: tab.id, url: tab.url, op: "OPEN", reply: "ok", at: started });
      // background.ts: an OPEN whose page the site sent on to a host outside the allow-list is `away` (no snapshot there).
      const leftTo = await this.awayHostNow();
      if (leftTo) return this.send({ t: "result", ok: false, failure: "away", host: leftTo } as never);
    } else if (!tab) {
      return this.send({ t: "result", ok: false, failure: "no_page" });
    } else if (act.op === "WAIT") {
      if (this.failLook?.({ shot: !!this.shotReq, n: this.failedLooks })) {
        this.failedLooks++;
        return this.send({ t: "result", ok: false, failure: "snapshot_failed", ms: clampMs(Date.now() - t0) });
      }
      // L2: the bench's slow page (WaOptions.slowMs) learns how long it was waited for; it never really sleeps.
      const wake = (tab.window as unknown as { __wake?: (ms: number) => void }).__wake;
      const ms = typeof raw.wait_ms === "number" ? raw.wait_ms : 0;
      this.waits.push({ runId, ms });
      if (wake && ms > 0) wake(ms);
      if (this.shotReq && this.moveOnLook) { const m = this.moveOnLook; this.moveOnLook = undefined; m(tab); }
      await tab.settle();
    } else {
      const at = this.lastLook;
      if (!at || at.tabId !== tab.id || raw.epoch !== at.epoch) failure = "stale_target";
      else {
        const el = act.target_id !== undefined ? at.snapshot.els[act.target_id] : undefined;
        const started = tick();
        const file = act.op === "UPLOAD" && act.file ? await this.fetchFile?.(runId, act.file) : undefined;
        // A tab closed under the act (the world closing while a late job runs): the real worker answers no_page, never throws.
        // The page navigated under the act (jsdom closed the old window: its methods throw): nothing was typed there.
        const dom0 = tab.dom;
        if (act.op === "CLICK" || (act.op === "TYPE" && act.submit)) this.watchBoxes(tab, false); // D-dialog1
        const r = await execAct(tab, at, act, value, file).catch((e: unknown) => {
          if (tab!.closed || windowGone(tab!)) return { reply: { ok: false as const, failure: "no_page" }, el: undefined };
          if (tab!.dom !== dom0) return { reply: { ok: false as const, failure: "stale_target" }, el: undefined };
          throw e;
        });
        if (file && r.reply.ok) this.uploads.push({ runId, key: act.file!, name: file.name, size: file.bytes.length, mime: file.mime, sha256: createHash("sha256").update(file.bytes).digest("hex") });
        // fix6: the site's download starts at the click whatever the page does after it (a download button often changes no page)
        if (act.op === "CLICK" && r.el) await this.afterClick?.(runId, r.el);
        acted = r.el;
        failure = r.reply.ok ? undefined : r.reply.failure;
        // D-dialog1: a prompt left for the user freezes the real page: `dialog`, no snapshot (background.ts runDo).
        if (this.boxPrompt) {
          this.boxPrompt = false;
          this.acts.push({ runId, tabId: tab.id, url: at.url, op: act.op, label: el?.label, role: el?.role, reply: "dialog", at: started });
          return this.send({ t: "result", ok: false, failure: "dialog", ...this.takeBoxes() });
        }
        if (this.replyLostOnLeave && tab!.url !== at.url) {
          this.lostReplies++;
          const closed = new Error("A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received");
          failure = landedThenLeft(closed, { url: at.url }, { url: tab!.url, status: "complete" }) ? undefined : "no_page";
        }
        this.acts.push({ runId, tabId: tab.id, url: at.url, op: act.op, label: el?.label, role: el?.role, reply: failure ?? "ok", at: started });
        if (failure === "gate") {
          // D-core3-a1-2 (background.ts): no matched kind = no local gate; the refusal is reported and the server decides.
          const kind = (act.target_id === undefined ? undefined : at.scan.controls.get(act.target_id)) ?? at.scan.gates[0]?.kind;
          if (kind === undefined) return this.send({ t: "result", ok: false, failure });
          this.gate = kind;
          this.send({ t: "gate", gate: kind });
          return this.send({ t: "result", ok: false, failure, gate_kind: kind });
        }
      }
    }
    if (!tab) return this.send({ t: "result", ok: false, failure: "no_page" });
    const after = look(tab, this.statics);
    const check = expectCheck(before, after, acted, act.target_id);
    this.patchCheck?.(check, acted);
    const ms = clampMs(Date.now() - t0); // B3: the speed metric, as the real worker sends it
    const dl = this.takeBoxes(); // D-dialog1
    this.send(failure ? { t: "result", ok: false, failure, check, ms, ...dl } : { t: "result", ok: true, check, ms, ...dl });
    await this.afterSnapshot(tab, after);
  }

  /**
   * Feature #7: the server's `extract` frame, answered by the REAL relay (apps/extension/src/extract-relay.ts) whose page
   * side is the REAL content-script logic (apps/extension/src/page/extract-run.ts: scan, read, find the next control) on
   * the jsdom page. Fakes, each named: `isHidden` is "never" (jsdom has no layout, so the real isHidden would hide every
   * element; the snapshot core still honours [hidden] / aria-hidden); `quiet` (whenQuiet in the browser) waits for the
   * click of the last `next` to finish and the tab to settle; the click goes through the fake executor like every other
   * click, AFTER the reply was sent (as the content script does). The log never holds a cell value.
   */
  private pendingClick?: Promise<void>;
  /** Bench hook (M1): the next `extract` frame of this op (or any) gets no reply: the socket drops and reconnects. */
  dropOnExtract?: "scan" | "read" | "next" | "any";
  /** Bench hook (fix3): drop the socket on `times` extract frames of `op`, after the first `after` frames of that op passed (counted over the whole run). */
  dropPlan?: { op: "scan" | "read" | "next"; after: number; times: number };
  private extractSeen: Partial<Record<"scan" | "read" | "next", number>> = {};
  /** Bench: how many `extract` frames of an op the fake extension has seen so far (for `dropPlan.after`). */
  extractSeenCount(op: "scan" | "read" | "next"): number { return this.extractSeen[op] ?? 0; }
  /** Bench: how many extract frames were dropped by the hooks above (a test asserts the drop really fired). */
  extractDrops = 0;
  private async runExtract(f: Extract<ServerFrame, { t: "extract" }>): Promise<void> {
    const tabOf = async () => { const t = await this.findRunTab(); return t?.dom ? t : undefined; };
    const log = (tab: Tab, op: string, reply: string) => this.acts.push({ runId: this.runId!, tabId: tab.id, url: tab.url, op, reply, at: tick() });
    await relayExtract(f, {
      findTab: async () => (await tabOf())?.id,
      gateOpen: async () => !!this.gate,
      sleep: async () => undefined,
      send: (frame) => this.send(frame),
      ask: async (_tabId, msg) => {
        const tab = await tabOf();
        if (!tab) throw new Error("no page");
        const req = zExtractRequest.parse(msg);
        const { reply, after } = await runExtractMessage(req, {
          root: tab.document.body as unknown as DomLike, url: tab.url, isHidden: () => false,
          quiet: async () => { await this.pendingClick; await tab.settle(); },
          click: (el) => {
            this.pendingClick = (async () => {
              const at = look(tab);
              const id = at.refs.indexOf(el);
              const r = id < 0 ? { reply: { ok: false as const, failure: "no_match" } } : await execAct(tab, at, { op: "CLICK", target_id: id }, undefined);
              log(tab, "EXTRACT_NEXT", r.reply.ok ? "ok" : r.reply.failure);
              await tab.settle();
            })();
          },
        });
        if (req.type === "extract_scan") log(tab, "EXTRACT_SCAN", "ok");
        else if (req.type === "extract_read") log(tab, "EXTRACT_READ", "ok");
        else if (!after) log(tab, "EXTRACT_NEXT", "absent");
        if (after) setImmediate(after);
        return reply;
      },
    });
  }

  private async afterSnapshot(tab: Tab, at: Look): Promise<void> {
    // background.ts: a page on a host outside the allow-list is never snapshotted; the answer is `away` with its host.
    const leftTo = await this.awayHostNow();
    if (leftTo) return this.send({ t: "result", ok: false, failure: "away", host: leftTo } as never);
    this.lastLook = at;
    const asked = this.shotReq;
    this.shotReq = undefined;
    const mode = this.shotMode;
    const want = mode && asked && asked.sig === at.snapshot.page_sig;
    const shot = !want ? undefined : mode.startsWith("real:") ? await realShot(at.snapshot, at.epoch, mode as Parameters<typeof realShot>[2], asked.ids) : fakeShot(at.snapshot, at.epoch, mode, asked.ids);
    if (shot) this.shotsSent.push({ mode: this.shotMode!, ids: shot.masked_ids, asked: asked!.ids, dyn: at.snapshot.els.filter((e) => e.shape !== undefined && e.label === undefined).map((e) => e.id), rects: shot.rects, png: shot.png });
    this.send({ t: "snapshot", snapshot: at.snapshot, epoch: at.epoch, ...(this.omitHostWhen?.(tab) ? {} : { host: this.hostOverride?.(tab) ?? tab.host }), tab_id: tab.id, ...(tab.status !== undefined ? { status: tab.status } : {}), ...(shot ? { shot } : {}) });
    const gates = this.mode === "training" ? at.scan.gates.filter((g) => g.kind !== "SUBMIT") : at.scan.gates;
    if (gates[0] && !this.gate && !at.scan.fillFirst) {
      this.gate = gates[0].kind;
      this.send({ t: "gate", gate: gates[0].kind });
    }
  }

  /** A fresh snapshot with no act before it (after continue, resume, a start that opened the tab). */
  private async sendFresh(): Promise<void> {
    if (this.held()) return;
    const tab = await this.findRunTab();
    // D-rev23 (background.ts sendFresh): no tab at all for a run that had one is `tab_gone`.
    if (!tab) {
      const away = await this.awayHostNow();
      if (away) return this.send({ t: "result", ok: false, failure: "away", host: away } as never);
      return this.send({ t: "result", ok: false, failure: this.runId && this.runTabs.has(this.runId) ? "tab_gone" : "no_page" });
    }
    await tab.settle();
    await this.afterSnapshot(tab, look(tab, this.statics));
  }

  private async continueGate(afterClick = false): Promise<void> {
    this.gate = null;
    this.approveGate = null;
    // D-rev24 (2): the continue after an approved click is the extension's own (after_click), not a panel press.
    this.send(afterClick ? { t: "continue", after_click: true } : { t: "continue" });
    await this.sendFresh();
  }

  // ── the user in the side panel ──────────────────────────────────────────────────────────────────────────

  /** The panel's main button: "i did it, continue" (a gate or a stuck step), or [Yes] at an approve gate (D-core2-2d). */
  pressContinue(): Promise<void> {
    return this.queued(async () => {
      // As the real panel: at an approve gate it sends `approve` with the gate id and keeps its gate (the click needs it).
      if (this.gate === "SUBMIT" && this.approveGate) return this.send({ t: "approve", gate_id: this.approveGate });
      if (this.phase === "stuck") {
        this.phase = "running";
        this.send({ t: "continue" });
        return this.sendFresh();
      }
      if (this.gate) return this.continueGate();
    });
  }

  /**
   * D-rev24 (1): the socket drops and the worker opens it again (a new JWT): the seq starts again at 1, as in the
   * real worker (socket.ts). Then `resendLastPress` = the outbox sending the last press again (same press id).
   */
  reconnect(): Promise<void> {
    return this.queued(async () => { this.socket?.close(4001); });
  }

  /** The worker's 30 s tick alarm: its socket is gone (closed by the server, 4400) and it opens one again for its run. */
  reattach(): Promise<void> {
    return this.queued(async () => { if (this.runId && !this.socket) this.connect(); });
  }

  resendLastPress(): Promise<void> {
    return this.queued(async () => { if (this.lastPress) this.send(this.lastPress); });
  }

  /** A side panel control. */
  control(action: "pause" | "resume" | "stop" | "skip" | "take_over"): Promise<void> {
    return this.queued(async () => {
      if (action === "pause") this.phase = "paused";
      if (action === "take_over") this.phase = "taken_over";
      if (action === "resume" && (this.phase === "paused" || this.phase === "taken_over")) this.phase = "running";
      this.send({ t: "control", action });
      if (action === "resume" || action === "skip") await this.sendFresh();
    });
  }

  /**
   * Never-stuck fault: the worker restarts and loses its memory (the allow-list cache, the last look). `browser`: the
   * whole browser restarted, so storage.session is gone too (the gate, the panel's phase, the run tab). The socket drops
   * and the worker opens a new one for its run (as the 30 s tick alarm does).
   */
  restart(o: { browser?: boolean } = {}): Promise<void> {
    return this.queued(async () => {
      this.cache = null;
      this.lastLook = undefined;
      if (o.browser) {
        this.gate = null;
        this.approveGate = null;
        this.phase = "running";
        this.runTab = undefined;
        if (this.runId) this.runTabs.delete(this.runId);
      }
      const runId = this.runId;
      this.socket?.close(1006);
      if (runId && !this.socket) { this.runId = runId; this.connect(); }
    });
  }

  /** The tab the run acts on now (undefined: none). */
  get tab(): Tab | undefined {
    return this.tabOf();
  }
}
