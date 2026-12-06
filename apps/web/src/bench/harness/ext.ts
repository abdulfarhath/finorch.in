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
 *   - approve_click (J3), secret_fill (J4), stuck, gate, gate_closed, focus_tab, progress.
 * Every frame in and out is logged; each `progress` frame is logged WITH the page state at that moment (the
 * invariant I3 reads it). Every outgoing frame is checked against `zClientFrame` first (contract.bench.ts).
 */
import { EventEmitter } from "node:events";
import type { WebSocket } from "ws";
import { zClientFrame, zServerFrame, type ApproveTarget, type ClientFrame, type HandoverKind, type ServerFrame } from "@orchesh/shared";
import { attachSocket } from "@/lib/ws/gateway";
import { tick, type Browser, type Tab } from "./browser";
import { approvedClick, execAct, expectCheck, look, secretFill, type Look } from "./exec";

/** Every `result.failure` this fake can send (contract.bench.ts checks them against CONTRACT.md §5.3). */
export const FAILURE_CODES = [
  "gate", "human_step", "paused", "invalid_act", "open_bad_url", "open_not_allowed", "no_page", "stale_target", "no_match", "no_effect", "not_typed",
] as const;

export type ExtStartMsg = { run_id: string; mode: "training" | "replay" | "demo" | "prepare"; start_url?: string; title?: string; who?: string };
type Phase = "running" | "stuck" | "paused";

export interface ActLog { runId: string; tabId: number | undefined; url: string; op: string; label?: string; role?: string; reply: string; at: number }
export interface ProgressLog { runId: string; frame: Extract<ServerFrame, { t: "progress" }>; page: Record<string, unknown> | null; at: number }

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
  readonly framesOut: { runId: string; frame: ClientFrame; ok: boolean }[] = [];
  readonly acts: ActLog[] = [];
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
  private lastLook: Look | undefined;
  gate: HandoverKind | null = null;
  phase: Phase = "running";
  private queue: Promise<void> = Promise.resolve();
  pending = 0;

  constructor(
    private readonly browser: Browser,
    private readonly who: { userId: string; deviceId: string },
    private readonly allowed: () => Promise<string[]>,
    private readonly probe: (tab: Tab | undefined) => Record<string, unknown> | null,
  ) {}

  // ── app page -> extension (CONTRACT §3) ───────────────────────────────────────────────────────────────────

  /** The app's `start` message. Returns the extension's reply. */
  async start(m: ExtStartMsg): Promise<{ ok: true } | { ok: false; error: string; detail?: string }> {
    return this.queued(async () => {
      if (this.runId === m.run_id && this.socket?.readyState === 1) return { ok: true as const };
      const hosts = await this.allowed();
      let tab: number | undefined;
      // A4: this run's start page was opened before (a retry, a resume of a parked run): the allowed tab used last.
      const reuse = m.start_url && this.startOpened.has(m.run_id) ? this.pickTab(undefined, hosts) : undefined;
      if (reuse !== undefined) tab = reuse;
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
      return { ok: true as const };
    });
  }

  private switchTo(runId: string, mode: ExtStartMsg["mode"], tab: number | undefined): void {
    if (this.runId !== runId) {
      this.socket?.close(1000);
      this.gate = null;
      this.phase = "running";
      this.lastLook = undefined;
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

  private send(frame: Record<string, unknown>): void {
    const sock = this.socket;
    if (!sock || !this.runId) return;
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
        if (f.start_url && this.tabOf() === undefined && !this.startOpened.has(runId)) {
          this.startOpened.add(runId);
          const hosts = await this.allowed();
          const u = this.checkUrl(f.start_url, hosts);
          if (!u.ok) return this.send({ t: "result", ok: false, failure: u.failure });
          const tab = await this.browser.open(f.start_url);
          this.runTab = tab.id;
          this.runTabs.set(runId, tab.id);
          await this.sendFresh();
        }
        return;
      }
      case "do": return this.runDo(f, raw, value);
      case "gate":
        this.phase = this.phase === "stuck" ? "running" : this.phase;
        this.gate = f.gate;
        return;
      case "gate_closed": {
        if (this.phase === "stuck") this.phase = "running";
        this.gate = null;
        return;
      }
      case "stuck":
        this.phase = "stuck";
        return;
      case "focus_tab": {
        const t = this.tabOf();
        if (t) this.browser.focus(t);
        return;
      }
      case "approve_click": {
        const t = this.tabOf();
        if (this.gate !== "SUBMIT" || !t) return this.send({ t: "approved", ok: false, failure: this.gate !== "SUBMIT" ? "no_gate" : "no_page" });
        const started = tick();
        const r = await approvedClick(t, f.target as ApproveTarget, f.page_sig);
        this.acts.push({ runId, tabId: t.id, url: t.url, op: "APPROVED_CLICK", label: f.target.label, role: f.target.role, reply: r.ok ? "ok" : r.failure, at: started });
        if (!r.ok) return this.send({ t: "approved", ok: false, failure: r.failure });
        this.send({ t: "approved", ok: true });
        return this.continueGate();
      }
      case "secret_fill": {
        const t = this.tabOf();
        const ok = !!t && !!value && (this.gate === "LOGIN" || this.gate === "CAPTCHA") && (await secretFill(t, f.host, f.page_sig, value));
        this.acts.push({ runId, tabId: t?.id, url: t?.url ?? "", op: "SECRET_FILL", reply: ok ? "ok" : "refused", at: tick() });
        return this.send({ t: "secret_filled", ok });
      }
      case "abort_step":
      case "progress":
        return;
    }
  }

  private checkUrl(url: string, hosts: string[]): { ok: true } | { ok: false; failure: "open_bad_url" | "open_not_allowed"; host?: string } {
    if (!URL.canParse(url)) return { ok: false, failure: "open_bad_url" };
    const u = new URL(url);
    if (u.username || u.password || !(u.protocol === "https:" || (u.protocol === "http:" && u.hostname === "localhost"))) return { ok: false, failure: "open_bad_url" };
    if (!hosts.includes(u.hostname)) return { ok: false, failure: "open_not_allowed", host: u.hostname };
    return { ok: true };
  }

  /** background.ts pickTab: the run's own tab while it is on an allowed host, else the allowed tab used last. */
  private pickTab(prefer: number | undefined, hosts: string[]): number | undefined {
    const ok = (t: Tab) => URL.canParse(t.url) && hosts.includes(new URL(t.url).hostname);
    const own = prefer === undefined ? undefined : this.browser.tab(prefer);
    if (own && ok(own)) return prefer;
    return this.browser.liveTabs().filter(ok).sort((a, b) => b.lastAccessed - a.lastAccessed)[0]?.id;
  }

  private async findRunTab(): Promise<Tab | undefined> {
    const id = this.pickTab(this.runTab, await this.allowed());
    this.runTab = id;
    if (id !== undefined && this.runId) this.runTabs.set(this.runId, id);
    return id === undefined ? undefined : this.browser.tab(id);
  }

  private held(): string | undefined {
    if (this.gate) return "gate";
    if (this.phase === "stuck") return "human_step";
    if (this.phase === "paused") return "paused";
    return undefined;
  }

  private async runDo(f: Extract<ServerFrame, { t: "do" }>, raw: Record<string, unknown>, value: string | undefined): Promise<void> {
    const runId = this.runId!;
    const held = this.held();
    if (held) return this.send({ t: "result", ok: false, failure: held });
    // `act` is a loose object in zServerFrame (CONTRACT §5.1 checks it in the page); the executor checks its fields.
    const act = f.act as { op: string; target_id?: number; url?: string; option?: string };
    const prepare = this.mode === "prepare" || this.mode === "demo";
    if (prepare && act.op !== "WAIT") return this.send({ t: "result", ok: false, failure: "invalid_act" });
    let tab = await this.findRunTab();
    const before = tab && this.lastLook?.tabId === tab.id && this.lastLook.epoch === raw.epoch ? this.lastLook : undefined;
    let failure: string | undefined;
    let acted: Element | undefined;
    if (act.op === "OPEN") {
      const hosts = await this.allowed();
      const u = this.checkUrl(act.url ?? "", hosts);
      if (!u.ok) return this.send({ t: "result", ok: false, failure: u.failure });
      const started = tick();
      if (tab && hosts.includes(tab.window.location.hostname)) await this.browser.load(tab, act.url!, "GET", new URLSearchParams());
      else {
        tab = await this.browser.open(act.url!);
        this.runTab = tab.id;
        this.runTabs.set(runId, tab.id);
      }
      await tab.settle();
      this.acts.push({ runId, tabId: tab.id, url: tab.url, op: "OPEN", reply: "ok", at: started });
    } else if (!tab) {
      return this.send({ t: "result", ok: false, failure: "no_page" });
    } else if (act.op === "WAIT") {
      await tab.settle();
    } else {
      const at = this.lastLook;
      if (!at || at.tabId !== tab.id || raw.epoch !== at.epoch) failure = "stale_target";
      else {
        const el = act.target_id !== undefined ? at.snapshot.els[act.target_id] : undefined;
        const started = tick();
        const r = await execAct(tab, at, act, value);
        acted = r.el;
        failure = r.reply.ok ? undefined : r.reply.failure;
        this.acts.push({ runId, tabId: tab.id, url: at.url, op: act.op, label: el?.label, role: el?.role, reply: failure ?? "ok", at: started });
        if (failure === "gate") {
          const kind = (act.target_id === undefined ? undefined : at.scan.controls.get(act.target_id)) ?? at.scan.gates[0]?.kind ?? "BLOCKED";
          this.gate = kind;
          this.send({ t: "gate", gate: kind });
          return this.send({ t: "result", ok: false, failure });
        }
      }
    }
    if (!tab) return this.send({ t: "result", ok: false, failure: "no_page" });
    const after = look(tab);
    const check = expectCheck(before, after, acted, act.target_id);
    this.send(failure ? { t: "result", ok: false, failure, check } : { t: "result", ok: true, check });
    this.afterSnapshot(tab, after);
  }

  private afterSnapshot(tab: Tab, at: Look): void {
    this.lastLook = at;
    this.send({ t: "snapshot", snapshot: at.snapshot, epoch: at.epoch, host: tab.host });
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
    if (!tab) return this.send({ t: "result", ok: false, failure: "no_page" });
    await tab.settle();
    this.afterSnapshot(tab, look(tab));
  }

  private async continueGate(): Promise<void> {
    this.gate = null;
    this.send({ t: "continue" });
    await this.sendFresh();
  }

  // ── the user in the side panel ──────────────────────────────────────────────────────────────────────────

  /** "i did it, continue" (a gate or a stuck step). */
  pressContinue(): Promise<void> {
    return this.queued(async () => {
      if (this.phase === "stuck") {
        this.phase = "running";
        this.send({ t: "continue" });
        return this.sendFresh();
      }
      if (this.gate) return this.continueGate();
    });
  }

  /** A side panel control. */
  control(action: "pause" | "resume" | "stop" | "skip" | "take_over"): Promise<void> {
    return this.queued(async () => {
      if (action === "pause") this.phase = "paused";
      if (action === "resume" && this.phase === "paused") this.phase = "running";
      this.send({ t: "control", action });
      if (action === "resume" || action === "skip") await this.sendFresh();
    });
  }

  /** The tab the run acts on now (undefined: none). */
  get tab(): Tab | undefined {
    return this.tabOf();
  }
}
