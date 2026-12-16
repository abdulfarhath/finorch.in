// D-srv: one Chrome per user, started on demand, closed after 15 idle minutes. To the engine each is a paired device
// "FINORCH browser" (the real extension worker runs against it, see worker-vm.ts). The control API is internal: the
// :3100 server calls it with a shared secret; the DevTools port of Chrome is 127.0.0.1 only.
import { timingSafeEqual } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { WebSocketServer } from "ws";
import { z } from "zod";
import { Cdp, type CdpLike } from "./cdp.ts";
import { type Launched, launchChrome } from "./chrome-launch.ts";
import type { LauncherClient } from "./launcher-client.ts";
import { type EgressProxy, startEgressProxy } from "./egress-proxy.ts";
import { downloadDirFor } from "./downloads.ts";
import { Viewer, type ViewerOut } from "./viewer.ts";
import { type Dist, type Worker, startWorker } from "./worker-vm.ts";

export interface HostConfig {
  profileRoot: string;
  dist: Dist;
  appOrigin: string;
  extOrigin: string;
  secret: string;
  idleMs?: number;
  /** After the last viewer of a taken-over run leaves: how long before the agent gets the run back (default 60 s). */
  takeoverGraceMs?: number;
  /** Ports besides 80 and 443 the egress proxy lets Chrome reach (tests; a deployment sets EGRESS_EXTRA_PORTS). */
  egressExtraPorts?: number[];
  /** The longest a takeover may be held, with or without a viewer (default 30 min). */
  takeoverMaxMs?: number;
  /** Tests give a fake launcher (the real one starts Chrome). */
  launch?: typeof launchChrome;
  /** The root launcher (launcher.ts): starts each user's Chrome under that user's own uid. Absent = dev: the host starts Chrome itself (same uid). */
  launcher?: Pick<LauncherClient, "launch" | "kill" | "downloads">;
  /** Dev container only: where the engine really is when APP_URL (localhost) is not reachable from inside it. */
  engineUrl?: string;
  /** Dev and tests only: let Chrome load local / private addresses (a test page on 127.0.0.1). Never set in a deployment. */
  allowPrivate?: boolean;
  /** Tests give a fake or a differently launched Chrome. */
  connect?: (userId: string) => Promise<{ cdp: CdpLike; kill: () => void }>;
}

/** Takeover is per user AND run: the flag of one run never leaks to the next run or to another user's. */
export const takeoverKey = (userId: string, runId: string): string => `${userId}:${runId}`;

/** What a viewer is to the host: a real WebSocket (multi-user mode) or one virtual socket over the dial-home link (one-run mode). */
export interface ViewerSocket {
  readonly readyState: number;
  readonly OPEN: number;
  send(data: string): void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- ws's own listener type; both events are read field by field
  on(event: string, listener: (...a: any[]) => void): unknown;
}

export class UserSession {
  lastActive = Date.now();
  /** D-cloudrun5 (G9): when this Chrome was opened (its browser time counts from here). */
  readonly openedAt = Date.now();
  readonly viewers = new Map<string, Set<Viewer>>();
  constructor(readonly userId: string, readonly cdp: CdpLike, readonly worker: Worker, readonly kill: () => void) {}
  touch(): void {
    this.lastActive = Date.now();
  }
  get viewerCount(): number {
    let n = 0;
    for (const s of this.viewers.values()) n += s.size;
    return n;
  }
}

export class BrowserHost {
  readonly sessions = new Map<string, UserSession>();
  /** `${userId}:${runId}` of every run whose user holds the takeover (input allowed). */
  readonly takeovers = new Set<string>();
  private readonly graceTimers = new Map<string, NodeJS.Timeout>();
  private readonly holdTimers = new Map<string, NodeJS.Timeout>();
  private readonly holdUntil = new Map<string, number>();
  private egress: Promise<EgressProxy> | undefined;
  private readonly opening = new Map<string, Promise<UserSession>>();
  private sweeper: NodeJS.Timeout | undefined;
  /** D-cloudrun5 (G9): bytes sent to viewers (every frame and notice, as sent), over the host's life. */
  streamBytes = 0;
  constructor(readonly cfg: HostConfig) {}

  startSweeper(everyMs = 60_000): void {
    this.sweeper = setInterval(() => void this.sweep(), everyMs);
    this.sweeper.unref();
  }

  session(userId: string): Promise<UserSession> {
    const have = this.sessions.get(userId);
    if (have) return Promise.resolve(have);
    let p = this.opening.get(userId);
    if (!p) {
      p = this.open(userId).finally(() => this.opening.delete(userId));
      this.opening.set(userId, p);
    }
    return p;
  }

  /** The one egress proxy (started once; main.ts starts it BEFORE the launcher is forked, which needs its URL). */
  egressProxy(): Promise<EgressProxy> {
    return (this.egress ??= startEgressProxy({ ...(this.cfg.allowPrivate ? { allowPrivate: true } : {}), ...(this.cfg.egressExtraPorts ? { extraPorts: this.cfg.egressExtraPorts } : {}) }));
  }

  private async open(userId: string): Promise<UserSession> {
    const lc = this.cfg.launcher;
    const c = this.cfg.connect
      ? await this.cfg.connect(userId)
      : lc
        ? await (async () => {
            // The launcher (root) starts Chrome as this user's own uid; the client has already checked that the DevTools socket belongs to that uid.
            const e = await lc.launch(userId);
            try {
              return { cdp: await (e.sock ? Cdp.connectPipe(e.sock) : Cdp.connect(`ws://127.0.0.1:${e.port}${e.path}`)), kill: () => void lc.kill(userId) };
            } catch (err) {
              void lc.kill(userId); // no Chrome stays behind when the host could not connect to it
              throw err;
            }
          })()
        : await (async () => {
          // One egress proxy for every Chrome: it checks the address actually connected to (rebinding, WebSocket).
          const proxy = await this.egressProxy();
          const l: Launched = await (this.cfg.launch ?? launchChrome)(this.cfg.profileRoot, userId, undefined, undefined, { proxy: proxy.url });
          return { cdp: await Cdp.connect(l.wsUrl), kill: l.kill };
        })();
    const worker = await startWorker(c.cdp, this.cfg.dist, { appOrigin: this.cfg.appOrigin, extOrigin: this.cfg.extOrigin, downloadDir: downloadDirFor(this.cfg.profileRoot, userId), ...(lc ? { downloadFiles: lc.downloads(userId) } : {}), ...(this.cfg.allowPrivate ? { allowPrivate: true } : {}), ...(this.cfg.engineUrl ? { engineUrl: this.cfg.engineUrl } : {}) });
    const s = new UserSession(userId, c.cdp, worker, c.kill);
    this.sessions.set(userId, s);
    return s;
  }

  /** Pair (when a code is given) and start a run in the user's server Chrome: exactly what the app page tells the extension. */
  async startRun(userId: string, start: Record<string, unknown>, pairCode?: string): Promise<unknown> {
    const s = await this.session(userId);
    s.touch();
    if (typeof start.run_id === "string") this.takeovers.delete(takeoverKey(userId, start.run_id)); // a run always starts with input refused
    if (pairCode) {
      // D-cloudrun1 (G6): the code is bound to THIS run, so the device of an earlier run is dropped first (unpair; the app has
      // revoked it at that run's end) and this run gets its own.
      await s.worker.panel({ t: "unpair" }).catch(() => undefined);
      const r = (await s.worker.app({ t: "pair", code: pairCode })) as { ok?: boolean; error?: string } | undefined;
      if (!r?.ok) return { ok: false, error: r?.error ?? "pair_failed" };
    }
    return s.worker.app(start);
  }

  /**
   * [Take over] / [Give back] for one run, in the order the real extension has (background.ts take_over / resume):
   *  on  = the worker's `take_over` FIRST (trusted input released, `do` refused, the engine told to hold), then input is allowed;
   *  off = input is refused FIRST, then the worker's `resume` (the engine goes on, a fresh snapshot is taken).
   * The web route does not pause or resume the run in the engine itself: that was a second pause.
   */
  async setTakeover(userId: string, runId: string, on: boolean): Promise<boolean> {
    const s = this.sessions.get(userId);
    if (!s) return false;
    s.touch();
    const key = takeoverKey(userId, runId);
    if (on) {
      // The worker must be on THIS run: the user's click is for a run, and the worker's take_over is for the run it has.
      const view = s.worker.storage.get("run") as { runId?: string } | undefined;
      if (!view?.runId || view.runId !== runId) return false;
      const r = (await s.worker.panel({ t: "take_over" }).catch(() => undefined)) as { ok?: boolean } | undefined;
      if (r?.ok === false) return false;
      // A repeated "take over" while held is a no-op for the clock: only the FIRST one starts the max hold (it cannot be renewed).
      if (!this.takeovers.has(key) || !this.holdUntil.has(key)) this.startHold(userId, runId);
      this.takeovers.add(key);
      for (const v of s.viewers.get(runId) ?? []) v.notify({ t: "takeover", on: true, until: this.holdUntil.get(key)! }); // the page shows the time left
    } else {
      this.takeovers.delete(key);
      this.clearHold(key);
      for (const v of s.viewers.get(runId) ?? []) v.notify({ t: "takeover", on: false }); // back to the agent's 2 fps at quality 40
      this.refreshViewers(s, runId);
      await s.worker.panel({ t: "resume" }).catch(() => undefined);
    }
    this.refreshViewers(s, runId);
    return true;
  }

  private clearHold(key: string): void {
    clearTimeout(this.holdTimers.get(key));
    this.holdTimers.delete(key);
    this.holdUntil.delete(key);
  }

  /** A takeover is never held for ever (a viewer that keeps reconnecting would keep the agent paused): after the max the agent gets the run back. */
  private startHold(userId: string, runId: string): void {
    const key = takeoverKey(userId, runId);
    this.clearHold(key);
    const ms = this.cfg.takeoverMaxMs ?? 30 * 60_000;
    this.holdUntil.set(key, Date.now() + ms);
    const t = setTimeout(() => {
      this.holdTimers.delete(key);
      this.holdUntil.delete(key);
      if (!this.takeovers.has(key)) return;
      const s = this.sessions.get(userId);
      void this.setTakeover(userId, runId, false).then(() => {
        for (const v of s?.viewers.get(runId) ?? []) v.notify({ t: "takeover", on: false });
      });
    }, ms);
    t.unref();
    this.holdTimers.set(key, t);
  }

  private clearGrace(key: string): void {
    clearTimeout(this.graceTimers.get(key));
    this.graceTimers.delete(key);
  }

  /** The last viewer of a taken-over run left: if nobody comes back in time, the agent gets the run back (give back = input off, then resume). */
  private startGrace(userId: string, runId: string): void {
    const key = takeoverKey(userId, runId);
    if (!this.takeovers.has(key)) return;
    this.clearGrace(key);
    const t = setTimeout(() => {
      this.graceTimers.delete(key);
      const s = this.sessions.get(userId);
      if (!s || (s.viewers.get(runId)?.size ?? 0) > 0 || !this.takeovers.has(key)) return;
      void this.setTakeover(userId, runId, false);
    }, this.cfg.takeoverGraceMs ?? 60_000);
    t.unref();
    this.graceTimers.set(key, t);
  }

  private refreshViewers(s: UserSession, runId: string): void {
    for (const v of s.viewers.get(runId) ?? []) void v.refresh();
  }

  /** The run ended: its takeover flag goes (even with no viewer), and every viewer of it stops its screencast and gets `end`. */
  async endRun(userId: string, runId: string): Promise<void> {
    this.takeovers.delete(takeoverKey(userId, runId));
    this.clearGrace(takeoverKey(userId, runId));
    this.clearHold(takeoverKey(userId, runId));
    const s = this.sessions.get(userId);
    const set = s?.viewers.get(runId);
    if (!s || !set) return;
    s.viewers.delete(runId);
    await Promise.all([...set].map((v) => v.end("run_ended")));
  }

  /** A viewer socket (already authenticated by the :3100 relay). */
  async attachViewer(userId: string, runId: string, ws: ViewerSocket): Promise<void> {
    const s = await this.session(userId);
    s.touch();
    const out = (m: ViewerOut) => {
      if (ws.readyState !== ws.OPEN) return;
      const text = JSON.stringify(m);
      this.streamBytes += Buffer.byteLength(text);
      ws.send(text);
    };
    const v = new Viewer({ cdp: s.cdp, session: () => s.worker.browser.front()?.sessionId, out, takeover: () => this.takeovers.has(takeoverKey(userId, runId)) });
    this.clearGrace(takeoverKey(userId, runId)); // someone is back: the takeover stays (hello says so, the page shows Give back)
    const set = s.viewers.get(runId) ?? new Set();
    set.add(v);
    s.viewers.set(runId, set);
    const held = this.takeovers.has(takeoverKey(userId, runId));
    const until = this.holdUntil.get(takeoverKey(userId, runId));
    out({ t: "hello", w: 1280, h: 800, takeover: held, ...(held && until ? { until } : {}) });
    await v.refresh();
    const tick = setInterval(() => void v.refresh(), 500);
    ws.on("message", (data) => {
      s.touch();
      try {
        void v.onClient(JSON.parse(String(data)));
      } catch {
        /* a bad frame from the client is ignored */
      }
    });
    ws.on("close", () => {
      clearInterval(tick);
      set.delete(v);
      // The user left. The takeover is HELD (a new viewer sees it in `hello` and can Give back); if nobody returns in the grace time, the agent gets the run back.
      if (set.size === 0) this.startGrace(userId, runId);
      void v.end("client_left");
    });
  }

  async sweep(now = Date.now()): Promise<string[]> {
    const idle = this.cfg.idleMs ?? 15 * 60_000;
    const closed: string[] = [];
    for (const [id, s] of this.sessions) {
      if (s.viewerCount === 0 && now - s.lastActive >= idle) {
        await this.closeUser(id);
        closed.push(id);
      }
    }
    return closed;
  }

  async closeUser(userId: string): Promise<void> {
    const s = this.sessions.get(userId);
    if (!s) return;
    this.sessions.delete(userId);
    for (const k of [...this.graceTimers.keys()]) if (k.startsWith(`${userId}:`) && !k.slice(userId.length + 1).includes(":")) this.clearGrace(k);
    for (const k of [...this.holdTimers.keys()]) if (k.startsWith(`${userId}:`) && !k.slice(userId.length + 1).includes(":")) this.clearHold(k);
    for (const k of [...this.takeovers]) if (k.startsWith(`${userId}:`) && !k.slice(userId.length + 1).includes(":")) this.takeovers.delete(k); // run ids are uuids: no ":"
    for (const set of s.viewers.values()) for (const v of set) await v.end("browser_closed");
    s.worker.close();
    s.cdp.close();
    s.kill();
  }

  async closeAll(): Promise<void> {
    clearInterval(this.sweeper);
    for (const id of [...this.sessions.keys()]) await this.closeUser(id);
    for (const k of [...this.graceTimers.keys()]) this.clearGrace(k);
    for (const k of [...this.holdTimers.keys()]) this.clearHold(k);
    await (await this.egress?.catch(() => undefined))?.close();
  }
}

const zStart = z.strictObject({ userId: z.string().min(1).max(100), pairCode: z.string().regex(/^[A-Z0-9]{8}$/).optional(), start: z.record(z.string(), z.unknown()) });
const zTakeover = z.strictObject({ userId: z.string().min(1).max(100), runId: z.uuid(), on: z.boolean() });
const zEnd = z.strictObject({ userId: z.string().min(1).max(100), runId: z.uuid() });

export function secretOk(given: string | undefined, secret: string): boolean {
  if (!given || secret.length < 16) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function body(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req) {
    n += (c as Buffer).length;
    if (n > 64 * 1024) throw new Error("too large");
    chunks.push(c as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

/** The control API: HTTP for start / takeover / end, a WebSocket `/stream?userId&runId` for the viewer. */
export function createControlServer(host: BrowserHost): Server {
  const secret = host.cfg.secret;
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  const server = createServer((req, res) => {
    const send = (code: number, o: unknown) => (res.writeHead(code, { "content-type": "application/json" }), res.end(JSON.stringify(o)));
    if (req.url === "/health") return send(200, { ok: true }); // no count: this route needs no secret
    if (!secretOk(req.headers["x-host-secret"] as string | undefined, secret)) return send(401, { error: "unauthorized" });
    void (async () => {
      try {
        const b = await body(req);
        if (req.url === "/sessions/start") {
          const p = zStart.parse(b);
          return send(200, await host.startRun(p.userId, p.start, p.pairCode));
        }
        if (req.url === "/sessions/takeover") {
          const p = zTakeover.parse(b);
          return send(200, { ok: await host.setTakeover(p.userId, p.runId, p.on) });
        }
        if (req.url === "/sessions/end") {
          const p = zEnd.parse(b);
          await host.endRun(p.userId, p.runId);
          return send(200, { ok: true });
        }
        send(404, { error: "not_found" });
      } catch {
        send(400, { error: "bad_request" });
      }
    })();
  });
  server.on("upgrade", (req, socket, head) => {
    const u = new URL(req.url ?? "/", "http://x");
    const userId = u.searchParams.get("userId") ?? "";
    const runId = u.searchParams.get("runId") ?? "";
    if (u.pathname !== "/stream" || !secretOk(req.headers["x-host-secret"] as string | undefined, secret) || !userId || !z.uuid().safeParse(runId).success) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => void host.attachViewer(userId, runId, ws).catch(() => ws.close()));
  });
  return server;
}

/**
 * The host's shared secret. Preferred: BROWSER_HOST_SECRET_FILE, a file only the host's uid can read (mode 0400 / 0600; a
 * group- or world-readable file is refused). Fallback for local dev: the BROWSER_HOST_SECRET env var.
 * NOTE: `delete process.env.X` only keeps the secret out of the env of CHILD processes spawned later. It does NOT change
 * /proc/<pid>/environ (that is the block the process started with), so a deployment must use the file, and Chrome must run
 * under another uid (chrome-launch.ts chromeIds) that cannot read this process's /proc entries or the file.
 */
export function takeSecret(env: NodeJS.ProcessEnv = process.env, key = "BROWSER_HOST_SECRET"): string {
  const file = env[`${key}_FILE`];
  let v: string | undefined;
  if (file) {
    const mode = statSync(file).mode;
    if (mode & 0o077) throw new Error(`${key}_FILE must be readable by its owner only (mode 0400 or 0600)`);
    v = readFileSync(file, "utf8").replace(/\r?\n$/, "");
    delete env[`${key}_FILE`];
  } else v = env[key];
  if (!v) throw new Error(`${key} is not set`);
  if (v.length < 16) throw new Error(`${key} must be at least 16 characters`);
  delete env[key];
  return v;
}
