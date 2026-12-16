/**
 * D-cloudrun11 (SHORTCUTS 409 closed): more than one web process. A host link lands on whichever web process the host dialled
 * (the owner, browser_tasks.owner). A request for that run that arrives on ANOTHER process (a takeover, a stop, a viewer) is
 * relayed to the owner over Postgres LISTEN/NOTIFY:
 *  - the owner LISTENs on the task's channel (`finorch_t_<task id>`) while it holds the link; a sender needs only the task id
 *    (from the run's open task row), never the owner's address;
 *  - answers and viewer frames go back on the asking process's own channel (`finorch_p_<hash of its id>`).
 * A message longer than one notification (Postgres: under 8000 bytes) is cut into numbered parts and put together again.
 * Nothing here reaches the host but through the owner's own HostLink (its checks stay the only way in).
 */
import { createHash, randomUUID } from "node:crypto";
import type { BrowserEnd, Db } from "@orchesh/db";
import type { HostLink, LinkRequest, LinkViewer } from "./link";

/** Publish / subscribe by channel name (Postgres LISTEN/NOTIFY in the app; an in-memory or PGlite one in tests). */
export interface Bus {
  publish(channel: string, payload: string): Promise<void>;
  /** Resolves once listening; the returned function stops it. */
  listen(channel: string, fn: (payload: string) => void): Promise<() => Promise<void>>;
}

/** One notification's payload at most (Postgres refuses 8000 bytes or more). */
export const NOTIFY_MAX_BYTES = 7_000;
/** Parts of one message at most (a host-link frame is at most 4 MiB: ~600 parts). */
const MAX_PARTS = 1_000;
/** A message whose parts did not all come in this long is dropped. */
const PARTS_TTL_MS = 10_000;
// shortcut: a viewer whose page socket is on another process than the host link gets its frames through the Postgres notify queue (base64 parts under 8 KB, one NOTIFY each) — upgrade: route /api/browser/stream to the owner process (sticky by run id) or a direct process-to-process socket, keeping the relay for control only (SHORTCUTS 419)
/** Viewer frames waiting to go out to one asking process: past this, new frames are dropped (the viewer is behind). */
const MAX_QUEUED = 50;

const CHANNEL_RE = /^[a-z0-9_]{1,63}$/;
export const taskChannel = (taskId: string): string => `finorch_t_${taskId.replace(/-/g, "").toLowerCase()}`;
export const processChannel = (pid: string): string => `finorch_p_${createHash("sha256").update(pid).digest("hex").slice(0, 32)}`;

/** A message as one or more notification payloads (each under NOTIFY_MAX_BYTES). */
export function toPayloads(msg: Record<string, unknown>): string[] {
  const s = JSON.stringify(msg);
  if (Buffer.byteLength(s) <= NOTIFY_MAX_BYTES) return [s];
  const b = Buffer.from(s).toString("base64");
  const size = NOTIFY_MAX_BYTES - 200;
  const n = Math.ceil(b.length / size);
  if (n > MAX_PARTS) return [];
  const id = randomUUID();
  return Array.from({ length: n }, (_, i) => JSON.stringify({ k: "part", id, i, n, d: b.slice(i * size, (i + 1) * size) }));
}

/** Puts cut messages together again (parts may come in any order; a message with parts missing goes after PARTS_TTL_MS). */
export class Parts {
  private readonly open = new Map<string, { n: number; got: (string | undefined)[]; count: number; at: number }>();
  constructor(private readonly now: () => number = Date.now) {}

  take(payload: string): Record<string, unknown> | null {
    let m: unknown;
    try {
      m = JSON.parse(payload);
    } catch {
      return null;
    }
    if (!m || typeof m !== "object") return null;
    const p = m as { k?: unknown; id?: unknown; i?: unknown; n?: unknown; d?: unknown };
    if (p.k !== "part") return m as Record<string, unknown>;
    if (typeof p.id !== "string" || typeof p.d !== "string" || !Number.isInteger(p.i) || !Number.isInteger(p.n)) return null;
    const n = p.n as number;
    const i = p.i as number;
    if (n < 1 || n > MAX_PARTS || i < 0 || i >= n) return null;
    this.sweep();
    const o = this.open.get(p.id) ?? { n, got: new Array<string | undefined>(n), count: 0, at: this.now() };
    if (o.n !== n) return null;
    if (o.got[i] === undefined) {
      o.got[i] = p.d;
      o.count++;
    }
    this.open.set(p.id, o);
    if (o.count < n) return null;
    this.open.delete(p.id);
    try {
      return JSON.parse(Buffer.from(o.got.join(""), "base64").toString()) as Record<string, unknown>;
    } catch {
      return null;
    }
  }

  private sweep(): void {
    const t = this.now();
    for (const [id, o] of this.open) if (t - o.at > PARTS_TTL_MS) this.open.delete(id);
  }
}

/** What the relay needs of its own process's supervisor. */
export interface LocalSide {
  /** The task's link when this process holds it, up and started (null: not here now). */
  linkOfTask(taskId: string): HostLink | null;
  /** Stop the task's browser here (the supervisor checks it still owns the task). */
  stopTask(taskId: string, why: BrowserEnd): Promise<void>;
}

const ENDS: readonly string[] = ["ended", "idle_no_viewer", "wall_clock", "not_started", "dsc_handback", "host_lost"];
type Reply = { ok: boolean; error?: string; data?: unknown };

/** The one request another process may relay: [Take over] / [Give back]. */
const relayable = (m: unknown): LinkRequest | null => {
  const r = m as { t?: unknown; on?: unknown } | null;
  return r && r.t === "takeover" && typeof r.on === "boolean" && Object.keys(r).length === 2 ? { t: "takeover", on: r.on } : null;
};

export class Relay {
  private listening: Promise<void> | undefined;
  private readonly served = new Map<string, Promise<() => Promise<void>>>();
  private readonly waiting = new Map<string, (r: Reply) => void>();
  /** Viewers this process opened on another process's link (the page's socket is here). */
  private readonly remote = new Map<string, { msg: Set<(m: Record<string, unknown>) => void>; close: Set<() => void>; ok: boolean; closed: boolean }>();
  /** Viewers this process opened on its own link for another process (vid -> its channel). */
  private readonly owned = new Map<string, { taskId: string; to: string; v: LinkViewer }>();
  /** One send queue per channel, so frames keep their order. */
  private readonly queues = new Map<string, { chain: Promise<void>; n: number }>();
  private readonly parts: Parts;

  constructor(
    private readonly bus: Bus,
    readonly pid: string,
    private readonly local: LocalSide,
    private readonly o: { replyMs?: number; openMs?: number; now?: () => number; log?: (m: string) => void } = {},
  ) {
    this.parts = new Parts(o.now);
  }

  /** Listen on this process's own channel (answers and frames for it). */
  ready(): Promise<void> {
    return (this.listening ??= this.bus.listen(processChannel(this.pid), (p) => this.onProcess(p)).then(() => undefined, (e: unknown) => {
      this.listening = undefined;
      throw e;
    }));
  }

  /** This process holds the task's link now: answer what other processes send for it. */
  serve(taskId: string): Promise<void> {
    if (!this.served.has(taskId)) {
      const un = this.bus.listen(taskChannel(taskId), (p) => void this.onTask(taskId, p));
      un.catch(() => this.served.delete(taskId));
      this.served.set(taskId, un);
    }
    return this.served.get(taskId)!.then(() => undefined);
  }

  /** The task's link is gone from this process: stop answering for it; viewers opened for others end. */
  async unserve(taskId: string): Promise<void> {
    const un = this.served.get(taskId);
    this.served.delete(taskId);
    for (const [vid, ov] of this.owned) if (ov.taskId === taskId) {
      this.owned.delete(vid);
      ov.v.close();
    }
    await (await un?.catch(() => null))?.().catch(() => undefined);
  }

  /** A request to the task's owner (answered by its link), or `{ok:false}` when no owner answers in time. */
  async request(taskId: string, m: LinkRequest, ms = this.o.replyMs ?? 10_000): Promise<Reply> {
    if (!relayable(m)) return { ok: false, error: "not relayed" };
    try {
      await this.ready();
    } catch {
      return { ok: false, error: "no relay" };
    }
    const rid = randomUUID();
    return new Promise<Reply>((res) => {
      const timer = setTimeout(() => done({ ok: false, error: "no answer" }), ms);
      timer.unref();
      const done = (r: Reply) => {
        if (!this.waiting.delete(rid)) return;
        clearTimeout(timer);
        res(r);
      };
      this.waiting.set(rid, done);
      this.send(taskChannel(taskId), { k: "req", from: this.pid, rid, m }).catch(() => done({ ok: false, error: "no relay" }));
    });
  }

  /** Ask the task's owner to stop its browser (fire and forget: no owner = the stale-owner reap ends it). */
  stop(taskId: string, why: BrowserEnd): Promise<void> {
    return this.send(taskChannel(taskId), { k: "stop", why }).catch(() => undefined);
  }

  /** A viewer on the task's link held by another process: frames come back on this process's channel. */
  openViewer(taskId: string): LinkViewer {
    const vid = randomUUID();
    const st = { msg: new Set<(m: Record<string, unknown>) => void>(), close: new Set<() => void>(), ok: false, closed: false };
    this.remote.set(vid, st);
    const shut = (tell: boolean) => {
      if (st.closed) return;
      st.closed = true;
      this.remote.delete(vid);
      clearTimeout(timer);
      if (tell) void this.send(taskChannel(taskId), { k: "vclose", vid }).catch(() => undefined);
      for (const f of st.close) f();
    };
    // No owner answered: the viewer ends (the page opens a new one).
    const timer = setTimeout(() => !st.ok && shut(true), this.o.openMs ?? 5_000);
    timer.unref();
    void this.ready().then(() => this.send(taskChannel(taskId), { k: "vopen", from: this.pid, vid })).catch(() => shut(false));
    return {
      send: (text) => {
        if (st.closed) return;
        let m: unknown;
        try {
          m = JSON.parse(text);
        } catch {
          return;
        }
        void this.send(taskChannel(taskId), { k: "vin", vid, m }).catch(() => undefined);
      },
      close: () => shut(true),
      onMessage: (fn) => void st.msg.add(fn),
      onClose: (fn) => (st.closed ? fn() : void st.close.add(fn)),
    };
  }

  /** Viewers open across processes now (tests and logs). */
  get viewers(): { remote: number; owned: number } {
    return { remote: this.remote.size, owned: this.owned.size };
  }

  private send(channel: string, msg: Record<string, unknown>, frame = false): Promise<void> {
    if (!CHANNEL_RE.test(channel)) return Promise.reject(new Error("bad channel"));
    const q = this.queues.get(channel) ?? { chain: Promise.resolve(), n: 0 };
    if (frame && q.n >= MAX_QUEUED) return Promise.resolve(); // the viewer is behind: this frame is dropped, the next ones go
    q.n++;
    this.queues.set(channel, q);
    const p = q.chain.then(async () => {
      for (const s of toPayloads(msg)) await this.bus.publish(channel, s);
    }).finally(() => {
      if (--q.n === 0 && this.queues.get(channel) === q) this.queues.delete(channel);
    });
    q.chain = p.catch(() => undefined);
    return p;
  }

  private async onTask(taskId: string, payload: string): Promise<void> {
    const m = this.parts.take(payload);
    if (!m || !this.served.has(taskId)) return;
    const from = typeof m.from === "string" && m.from.length <= 64 ? m.from : null;
    const vid = typeof m.vid === "string" && /^[A-Za-z0-9-]{1,40}$/.test(m.vid) ? m.vid : null;
    if (m.k === "req" && from && typeof m.rid === "string" && m.rid.length <= 40) {
      const link = this.local.linkOfTask(taskId);
      const req = relayable(m.m);
      if (!link || !req) return; // not held here now (another process may answer; else the asker times out)
      const r = await link.request(req);
      await this.send(processChannel(from), { k: "rep", rid: m.rid, r }).catch(() => undefined);
    } else if (m.k === "stop" && typeof m.why === "string" && ENDS.includes(m.why)) {
      await this.local.stopTask(taskId, m.why as BrowserEnd).catch(() => undefined);
    } else if (m.k === "vopen" && from && vid) {
      const to = processChannel(from);
      const link = this.local.linkOfTask(taskId);
      if (!link) return void this.send(to, { k: "vgone", vid }).catch(() => undefined);
      if (this.owned.has(vid)) return;
      const v = link.openViewer();
      this.owned.set(vid, { taskId, to, v });
      v.onMessage((out) => void this.send(to, { k: "vout", vid, m: out }, true).catch(() => undefined));
      v.onClose(() => {
        if (this.owned.get(vid)?.v === v) this.owned.delete(vid);
        void this.send(to, { k: "vgone", vid }).catch(() => undefined);
      });
      await this.send(to, { k: "vok", vid }).catch(() => undefined);
    } else if (m.k === "vin" && vid) {
      this.owned.get(vid)?.v.send(JSON.stringify(m.m));
    } else if (m.k === "vclose" && vid) {
      const ov = this.owned.get(vid);
      this.owned.delete(vid);
      ov?.v.close();
    }
  }

  private onProcess(payload: string): void {
    const m = this.parts.take(payload);
    if (!m) return;
    if (m.k === "rep" && typeof m.rid === "string") {
      const r = m.r as Reply | undefined;
      this.waiting.get(m.rid)?.(r && typeof r.ok === "boolean" ? r : { ok: false, error: "bad answer" });
      return;
    }
    const st = typeof m.vid === "string" ? this.remote.get(m.vid) : undefined;
    if (!st) return;
    if (m.k === "vok") st.ok = true;
    else if (m.k === "vout" && m.m && typeof m.m === "object") for (const f of st.msg) f(m.m as Record<string, unknown>);
    else if (m.k === "vgone") {
      st.closed = true;
      this.remote.delete(m.vid as string);
      for (const f of st.close) f();
    }
  }
}

/**
 * The app's bus: NOTIFY through the jobs pool, LISTEN on ONE held connection of it (re-listened after a drop). `pool` is read
 * lazily, so a process that never relays never holds a connection.
 */
type Pool = Db["$client"];
/** pg PoolClient (the last `connect` overload is the callback form, so it is read from its callback), as in ws/gateway.ts. */
type PoolClient = NonNullable<Parameters<Parameters<Pool["connect"]>[0]>[1]>;

export function pgBus(pool: () => Promise<Pool>, log?: (m: string) => void): Bus {
  const handlers = new Map<string, Set<(p: string) => void>>();
  let client: Promise<PoolClient> | undefined;
  let retry: NodeJS.Timeout | undefined;
  const ident = (ch: string): string => {
    if (!CHANNEL_RE.test(ch)) throw new Error("bad channel");
    return `"${ch}"`;
  };
  const relisten = (): void => {
    if (retry) return;
    retry = setTimeout(() => {
      retry = undefined;
      void connect().then(async (c) => {
        for (const ch of handlers.keys()) await c.query(`LISTEN ${ident(ch)}`);
      }).catch(() => relisten());
    }, 2_000);
    retry.unref();
  };
  const connect = (): Promise<PoolClient> => (client ??= pool().then((p) => p.connect()).then((c) => {
    c.on("notification", (n: { channel: string; payload?: string }) => {
      for (const f of handlers.get(n.channel) ?? []) f(n.payload ?? "");
    });
    c.on("error", () => {
      log?.("relay: the LISTEN connection dropped; listening again");
      client = undefined;
      c.release(true);
      relisten();
    });
    return c;
  }, (e: unknown) => {
    client = undefined;
    throw e;
  }));
  return {
    publish: async (ch, payload) => {
      ident(ch);
      await (await pool()).query("select pg_notify($1, $2)", [ch, payload]);
    },
    listen: async (ch, fn) => {
      let set = handlers.get(ch);
      if (!set) {
        set = new Set();
        handlers.set(ch, set);
        try {
          await (await connect()).query(`LISTEN ${ident(ch)}`);
        } catch (e) {
          handlers.delete(ch);
          throw e;
        }
      }
      set.add(fn);
      const mine = set;
      return async () => {
        mine.delete(fn);
        if (mine.size || handlers.get(ch) !== mine) return;
        handlers.delete(ch);
        await (await client?.catch(() => undefined))?.query(`UNLISTEN ${ident(ch)}`).catch(() => undefined);
      };
    },
  };
}
