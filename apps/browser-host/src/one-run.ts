// D-cloudrun2: the browser host's "one run" mode. One process = one Chrome, one extension worker, one run (G1-G3), with an
// ephemeral profile (G7: a new temp dir, deleted at the end; no shared disk). It has NO inbound port: it dials home to the app
// (HOST_LINK_PATH, WSS) with a 60 s single-use start ticket, and every control message and the viewer stream go over that one
// socket (packages/shared host-link.ts). No long-lived shared secret: the ticket is spent at the app on the first dial.
// The multi-user mode (host.ts createControlServer) stays for dev until this path is proven.
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { HOST_LINK_MAX_BYTES, HOST_LINK_VERSION, type HostDown, type HostUp, type LinkCookie, parseLinkFrame, zHostDown } from "@orchesh/shared";
import { BrowserHost, type HostConfig, type ViewerSocket } from "./host.ts";

/** The one user of a one-run host (the app knows who it is; the host never needs the real id). */
export const RUN_USER = "run";

export interface OneRunConfig extends Omit<HostConfig, "secret" | "profileRoot"> {
  /** wss://<app>/api/browser/host (ws:// only to a loopback address, or with allowPrivate in dev). */
  dialUrl: string;
  ticket: string;
  runId: string;
  /** Where the ephemeral profile dir is made (default the OS temp dir); it is deleted at the end. */
  tmpRoot?: string;
  /** How often the meter goes home (default 15 s). */
  meterEveryMs?: number;
  /** After hello, the app must send `start` within this (default 90 s), or the host ends. */
  startWithinMs?: number;
  /** Backstop: the host ends by itself after this, whatever the app says (default 50 min; the app's own wall clock is 45). */
  maxMs?: number;
  now?: () => number;
  /** Tests: a WebSocket class (the real one dials). */
  WebSocketImpl?: typeof WebSocket;
}

/** `dialUrl` must be wss, except to a loopback address (dev and tests) or when private addresses are allowed (dev container). */
export function dialUrlOk(url: string, allowPrivate = false): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.username || u.password || u.search || u.hash) return false;
  if (u.protocol === "wss:") return true;
  return u.protocol === "ws:" && (allowPrivate || ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname));
}

/** A viewer over the link: the host's attachViewer talks to it like a WebSocket. */
class VirtualSocket extends EventEmitter implements ViewerSocket {
  readonly OPEN = 1;
  readyState = 1;
  constructor(private readonly push: (text: string) => void) {
    super();
  }
  send(text: string): void {
    if (this.readyState === this.OPEN) this.push(text);
  }
  shut(): void {
    if (this.readyState !== this.OPEN) return;
    this.readyState = 3;
    this.emit("close");
  }
}

/** A cookie belongs to a site when its domain is the site or a subdomain of it (a leading dot is ignored). */
export const cookieOfSite = (domain: string, site: string): boolean => {
  const d = domain.replace(/^\./, "").toLowerCase();
  return d === site || d.endsWith(`.${site}`);
};

export class OneRun {
  readonly host: BrowserHost;
  readonly profileRoot: string;
  private ws: WebSocket | undefined;
  private readonly viewers = new Map<string, VirtualSocket>();
  private readonly startedAt: number;
  private endedAt: number | undefined;
  private timers: NodeJS.Timeout[] = [];
  private startTimer: NodeJS.Timeout | undefined;
  private finished: Promise<string> | undefined;
  private resolveDone!: (why: string) => void;
  readonly done: Promise<string>;
  private readonly now: () => number;

  constructor(readonly cfg: OneRunConfig) {
    if (!dialUrlOk(cfg.dialUrl, cfg.allowPrivate)) throw new Error("DIAL_URL must be wss://<app>/api/browser/host (ws:// only to a loopback address)");
    if (!/^[A-Za-z0-9_-]{20,100}$/.test(cfg.ticket)) throw new Error("START_TICKET is malformed");
    this.now = cfg.now ?? Date.now;
    this.startedAt = this.now();
    this.profileRoot = mkdtempSync(join(cfg.tmpRoot ?? tmpdir(), "finorch-run-")); // G7: ephemeral, this run only
    const { dialUrl: _d, ticket: _t, runId: _r, tmpRoot: _tr, meterEveryMs: _m, startWithinMs: _s, maxMs: _x, now: _n, WebSocketImpl: _w, ...hostCfg } = cfg;
    this.host = new BrowserHost({ ...hostCfg, profileRoot: this.profileRoot, secret: "" }); // no control server in this mode: no secret
    this.done = new Promise((r) => (this.resolveDone = r));
  }

  /** G9: browser time of this task (since the host started; the container is billed from about then) and stream bytes so far. */
  meter(): { browser_ms: number; stream_bytes: number } {
    return { browser_ms: Math.max(0, (this.endedAt ?? this.now()) - this.startedAt), stream_bytes: this.host.streamBytes };
  }

  /** Dial home. Resolves when the link is open and `hello` is sent; `done` resolves when the run's browser ends. */
  dial(): Promise<void> {
    const Impl = this.cfg.WebSocketImpl ?? WebSocket;
    const ws = new Impl(this.cfg.dialUrl, { headers: { authorization: `Bearer ${this.cfg.ticket}` }, perMessageDeflate: false, maxPayload: HOST_LINK_MAX_BYTES, handshakeTimeout: 15_000 });
    this.ws = ws;
    const max = setTimeout(() => void this.finish("max_time"), this.cfg.maxMs ?? 50 * 60_000);
    max.unref();
    this.timers.push(max);
    return new Promise((resolve, reject) => {
      ws.once("open", () => {
        this.send({ t: "hello", v: HOST_LINK_VERSION, run_id: this.cfg.runId });
        const meter = setInterval(() => this.send({ t: "meter", ...this.meter() }), this.cfg.meterEveryMs ?? 15_000);
        meter.unref();
        this.timers.push(meter);
        this.startTimer = setTimeout(() => void this.finish("not_started"), this.cfg.startWithinMs ?? 90_000);
        this.startTimer.unref();
        resolve();
      });
      ws.once("error", (e) => {
        reject(e);
        void this.finish("link_lost");
      });
      ws.on("message", (data) => void this.onDown(parseLinkFrame(zHostDown, data)));
      // shortcut: a lost link is not redialled (the ticket is single use): the host ends and the app pauses the run (resume = a new task) — upgrade: a short-lived redial token handed over the link
      ws.on("close", () => void this.finish("link_lost"));
    });
  }

  private send(m: HostUp): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  private async onDown(m: HostDown | null): Promise<void> {
    if (!m || this.finished) return;
    if (m.t === "start") {
      clearTimeout(this.startTimer);
      const r = (await this.host.startRun(RUN_USER, m.start, m.pairCode).catch(() => ({ ok: false, error: "start_failed" }))) as { ok?: boolean; error?: string } | undefined;
      this.send({ t: "reply", id: m.id, ok: r?.ok === true, ...(r?.ok !== true ? { error: String(r?.error ?? "start_failed").slice(0, 200) } : {}) });
    } else if (m.t === "takeover") {
      const ok = await this.host.setTakeover(RUN_USER, this.cfg.runId, m.on).catch(() => false);
      this.send({ t: "reply", id: m.id, ok });
    } else if (m.t === "view_open") {
      if (this.viewers.has(m.vid)) return;
      const v = new VirtualSocket((text) => {
        let out: Record<string, unknown>;
        try {
          out = JSON.parse(text) as Record<string, unknown>;
        } catch {
          return;
        }
        this.send({ t: "view_out", vid: m.vid, m: out });
      });
      this.viewers.set(m.vid, v);
      await this.host.attachViewer(RUN_USER, this.cfg.runId, v).catch(() => v.shut());
    } else if (m.t === "view_in") {
      this.viewers.get(m.vid)?.emit("message", JSON.stringify(m.m));
    } else if (m.t === "view_close") {
      this.viewers.get(m.vid)?.shut();
      this.viewers.delete(m.vid);
    } else if (m.t === "state_in") {
      const s = await this.host.session(RUN_USER);
      if (m.cookies.length) await s.cdp.send("Storage.setCookies", { cookies: m.cookies }).catch(() => undefined);
    } else if (m.t === "state_out") {
      const s = this.host.sessions.get(RUN_USER);
      const all = s ? (((await s.cdp.send("Storage.getCookies").catch(() => ({ cookies: [] }))) as { cookies?: LinkCookie[] }).cookies ?? []) : [];
      const keep = all.filter((c) => m.sites.some((site) => cookieOfSite(c.domain, site)))
        .map((c) => ({ name: c.name, value: c.value, domain: c.domain, path: c.path, ...(c.expires !== undefined && c.expires > 0 ? { expires: c.expires } : {}), ...(c.httpOnly ? { httpOnly: true } : {}), ...(c.secure ? { secure: true } : {}), ...(c.sameSite ? { sameSite: c.sameSite } : {}) }));
      this.send({ t: "reply", id: m.id, ok: true, data: { cookies: keep } });
    } else if (m.t === "end") {
      await this.finish(m.why);
    }
  }

  /** End once: the last meter and `bye` go home, the run's viewers end, Chrome closes, the profile is deleted. */
  finish(why: string): Promise<string> {
    return (this.finished ??= (async () => {
      for (const t of this.timers) {
        clearTimeout(t);
        clearInterval(t);
      }
      clearTimeout(this.startTimer);
      await this.host.endRun(RUN_USER, this.cfg.runId).catch(() => undefined);
      for (const v of this.viewers.values()) v.shut();
      this.viewers.clear();
      await this.host.closeAll().catch(() => undefined);
      this.endedAt = this.now();
      this.send({ t: "meter", ...this.meter() });
      this.send({ t: "bye", why: /^[a-z_]{1,40}$/.test(why) ? why : "ended" });
      this.ws?.close(1000, "bye");
      rmSync(this.profileRoot, { recursive: true, force: true });
      this.resolveDone(why);
      return why;
    })());
  }
}
