// D-srv: one Chrome per user, started on demand, closed after 15 idle minutes. To the engine each is a paired device
// "FINORCH browser" (the real extension worker runs against it, see worker-vm.ts). The control API is internal: the
// :3100 server calls it with a shared secret; the DevTools port of Chrome is 127.0.0.1 only.
import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { type WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import { Cdp, type CdpLike } from "./cdp.ts";
import { launchChrome } from "./chrome-launch.ts";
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
  /** Dev container only: where the engine really is when APP_URL (localhost) is not reachable from inside it. */
  engineUrl?: string;
  /** Dev and tests only: let Chrome load local / private addresses (a test page on 127.0.0.1). Never set in a deployment. */
  allowPrivate?: boolean;
  /** Tests give a fake or a differently launched Chrome. */
  connect?: (userId: string) => Promise<{ cdp: CdpLike; kill: () => void }>;
}

/** Takeover is per user AND run: the flag of one run never leaks to the next run or to another user's. */
export const takeoverKey = (userId: string, runId: string): string => `${userId}:${runId}`;

export class UserSession {
  lastActive = Date.now();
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
  private readonly opening = new Map<string, Promise<UserSession>>();
  private sweeper: NodeJS.Timeout | undefined;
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

  private async open(userId: string): Promise<UserSession> {
    const c = this.cfg.connect
      ? await this.cfg.connect(userId)
      : await (async () => {
          const l = await launchChrome(this.cfg.profileRoot, userId);
          return { cdp: await Cdp.connect(l.wsUrl), kill: l.kill };
        })();
    const worker = await startWorker(c.cdp, this.cfg.dist, { appOrigin: this.cfg.appOrigin, extOrigin: this.cfg.extOrigin, downloadDir: downloadDirFor(this.cfg.profileRoot, userId), ...(this.cfg.allowPrivate ? { allowPrivate: true } : {}), ...(this.cfg.engineUrl ? { engineUrl: this.cfg.engineUrl } : {}) });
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
      const r = (await s.worker.panel({ t: "take_over" }).catch(() => undefined)) as { ok?: boolean } | undefined;
      if (r?.ok === false) return false;
      this.takeovers.add(key);
    } else {
      this.takeovers.delete(key);
      this.refreshViewers(s, runId);
      await s.worker.panel({ t: "resume" }).catch(() => undefined);
    }
    this.refreshViewers(s, runId);
    return true;
  }

  private refreshViewers(s: UserSession, runId: string): void {
    for (const v of s.viewers.get(runId) ?? []) void v.refresh();
  }

  /** The run ended: its takeover flag goes (even with no viewer), and every viewer of it stops its screencast and gets `end`. */
  async endRun(userId: string, runId: string): Promise<void> {
    this.takeovers.delete(takeoverKey(userId, runId));
    const s = this.sessions.get(userId);
    const set = s?.viewers.get(runId);
    if (!s || !set) return;
    s.viewers.delete(runId);
    await Promise.all([...set].map((v) => v.end("run_ended")));
  }

  /** A viewer socket (already authenticated by the :3100 relay). */
  async attachViewer(userId: string, runId: string, ws: WebSocket): Promise<void> {
    const s = await this.session(userId);
    s.touch();
    const out = (m: ViewerOut) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
    };
    const v = new Viewer({ cdp: s.cdp, session: () => s.worker.browser.front()?.sessionId, out, takeover: () => this.takeovers.has(takeoverKey(userId, runId)) });
    const set = s.viewers.get(runId) ?? new Set();
    set.add(v);
    s.viewers.set(runId, set);
    out({ t: "hello", w: 1280, h: 800, takeover: this.takeovers.has(takeoverKey(userId, runId)) });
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
      // The user left: input goes off for this run (the next viewer, or the next run, starts with it refused).
      if (set.size === 0) this.takeovers.delete(takeoverKey(userId, runId));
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
    for (const k of [...this.takeovers]) if (k.startsWith(`${userId}:`) && !k.slice(userId.length + 1).includes(":")) this.takeovers.delete(k); // run ids are uuids: no ":"
    for (const set of s.viewers.values()) for (const v of set) await v.end("browser_closed");
    s.worker.close();
    s.cdp.close();
    s.kill();
  }

  async closeAll(): Promise<void> {
    clearInterval(this.sweeper);
    for (const id of [...this.sessions.keys()]) await this.closeUser(id);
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

/** Read the secret once and take it out of `process.env`, so nothing that copies the env later (a child process, a crash dump) holds it. */
export function takeSecret(env: NodeJS.ProcessEnv = process.env, key = "BROWSER_HOST_SECRET"): string {
  const v = env[key];
  if (!v) throw new Error(`${key} is not set`);
  if (v.length < 16) throw new Error(`${key} must be at least 16 characters`);
  delete env[key];
  return v;
}
