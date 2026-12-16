/**
 * D-cloudrun3: the app's end of the live browser's dial-home link (packages/shared host-link.ts). A one-run browser host
 * connects to HOST_LINK_PATH with `Authorization: Bearer <start ticket>`; the ticket is claimed (single use, 60 s) BEFORE
 * the upgrade completes, and the host's first frame must be `hello` for the very run the ticket was made for.
 * After that the link carries the run's control (start, takeover, end) and its viewers (view_open / view_in / view_out).
 * The host has no port of its own: nothing can reach it but this socket.
 * D-cloudrun10: after a drop the host dials again with `Authorization: Redial <token>` (a single-use redial token the app handed
 * it over the link); the token is claimed the same way and the supervisor re-attaches the task (the run goes on).
 */
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { randomUUID } from "node:crypto";
import type { WebSocket, WebSocketServer } from "ws";
import { type HostDown, type HostUp, LINK_REDIAL_SCHEME, LINK_TICKET_SCHEME, parseLinkFrame, zHostUp } from "@orchesh/shared";
import type { ClaimedTask } from "@orchesh/db";

type Down = HostDown extends infer D ? (D extends { id: number } ? Omit<D, "id"> : never) : never;
export type LinkRequest = Down;

/** A viewer channel over the link: the stream relay talks to it like an upstream WebSocket. */
export interface LinkViewer {
  send(text: string): void;
  close(): void;
  onMessage(fn: (m: Record<string, unknown>) => void): void;
  onClose(fn: () => void): void;
}

export interface LinkSocket {
  readyState: number;
  readonly OPEN: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: "message", fn: (data: unknown) => void): unknown;
  on(event: "close", fn: () => void): unknown;
}

export class HostLink {
  private nextId = 1;
  private readonly pending = new Map<number, { res: (r: { ok: boolean; error?: string; data?: unknown }) => void; timer: NodeJS.Timeout }>();
  private readonly viewers = new Map<string, { msg: Set<(m: Record<string, unknown>) => void>; close: Set<() => void>; visible: boolean }>();
  private readonly upFns = new Set<(m: HostUp) => void>();
  private readonly closeFns = new Set<() => void>();
  closed = false;

  constructor(readonly task: ClaimedTask, private readonly ws: LinkSocket, private readonly replyMs = 45_000) {
    ws.on("message", (d) => this.onFrame(d));
    ws.on("close", () => this.onClosed());
  }

  get runId(): string {
    return this.task.runId;
  }

  get viewerCount(): number {
    return this.viewers.size;
  }

  /** Viewers whose run page is visible (Page Visibility API, `{k:"vis"}`): only they count as someone watching. */
  get watchers(): number {
    let n = 0;
    for (const v of this.viewers.values()) if (v.visible) n++;
    return n;
  }

  send(m: HostDown): void {
    if (!this.closed && this.ws.readyState === this.ws.OPEN) this.ws.send(JSON.stringify(m));
  }

  /** A request the host answers with `reply` (or `{ok:false}` on timeout or when the link goes). */
  request(m: LinkRequest, ms = this.replyMs): Promise<{ ok: boolean; error?: string; data?: unknown }> {
    if (this.closed) return Promise.resolve({ ok: false, error: "link closed" });
    const id = this.nextId++;
    return new Promise((res) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        res({ ok: false, error: "no answer" });
      }, ms);
      timer.unref();
      this.pending.set(id, { res, timer });
      this.send({ ...m, id } as HostDown);
    });
  }

  onUp(fn: (m: HostUp) => void): () => void {
    this.upFns.add(fn);
    return () => this.upFns.delete(fn);
  }

  onClose(fn: () => void): void {
    if (this.closed) fn();
    else this.closeFns.add(fn);
  }

  /** Open a viewer channel (the app's stream relay checked the user, the token and the run first). */
  openViewer(): LinkViewer {
    const vid = randomUUID();
    const ch = { msg: new Set<(m: Record<string, unknown>) => void>(), close: new Set<() => void>(), visible: true };
    this.viewers.set(vid, ch);
    this.send({ t: "view_open", vid });
    return {
      send: (text) => {
        let m: unknown;
        try {
          m = JSON.parse(text);
        } catch {
          return;
        }
        if (!this.viewers.has(vid)) return;
        const v = m as { k?: unknown; on?: unknown };
        if (v && v.k === "vis" && typeof v.on === "boolean") ch.visible = v.on;
        this.send({ t: "view_in", vid, m });
      },
      close: () => {
        if (!this.viewers.delete(vid)) return;
        this.send({ t: "view_close", vid });
        for (const f of ch.close) f();
      },
      onMessage: (fn) => void ch.msg.add(fn),
      onClose: (fn) => void ch.close.add(fn),
    };
  }

  close(code = 1000, why = "end"): void {
    this.ws.close(code, why);
    this.onClosed();
  }

  private onFrame(d: unknown): void {
    const m = parseLinkFrame(zHostUp, d);
    if (!m) return;
    if (m.t === "reply") {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      clearTimeout(p.timer);
      p.res({ ok: m.ok, ...(m.error ? { error: m.error } : {}), ...(m.data !== undefined ? { data: m.data } : {}) });
      return;
    }
    if (m.t === "view_out") {
      const ch = this.viewers.get(m.vid);
      if (ch) for (const f of ch.msg) f(m.m);
      return;
    }
    for (const f of this.upFns) f(m);
  }

  private onClosed(): void {
    if (this.closed) return;
    this.closed = true;
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.res({ ok: false, error: "link closed" });
    }
    this.pending.clear();
    for (const [, ch] of this.viewers) for (const f of ch.close) f();
    this.viewers.clear();
    for (const f of this.closeFns) f();
    this.closeFns.clear();
  }
}

/** The bearer token of an upgrade request, or null. Never a query parameter (it would land in access logs). */
export function bearerOf(req: Pick<IncomingMessage, "headers" | "url">): string | null {
  const a = linkAuthOf(req);
  return a?.kind === "ticket" ? a.secret : null;
}

/** The dial's credential: a start ticket (`Bearer`) or, after a drop, a redial token (`Redial`). Never in the query string. */
export function linkAuthOf(req: Pick<IncomingMessage, "headers" | "url">): { kind: "ticket" | "redial"; secret: string } | null {
  if ((req.url ?? "").includes("?")) return null;
  const h = req.headers.authorization;
  const m = typeof h === "string" ? /^(\w+) ([A-Za-z0-9_-]{20,100})$/.exec(h) : null;
  if (!m) return null;
  if (m[1] === LINK_TICKET_SCHEME) return { kind: "ticket", secret: m[2]! };
  if (m[1] === LINK_REDIAL_SCHEME) return { kind: "redial", secret: m[2]! };
  return null;
}

export interface HostUpgradeDeps {
  claim: (ticket: string) => Promise<ClaimedTask | null>;
  /** D-cloudrun10: spend a redial token (null: no redial on this server, or the token is not good). */
  redial?: (token: string) => Promise<ClaimedTask | null>;
  /** The link is up (hello matched the run): the supervisor takes it from here. `again`: a redial of a task that was live. */
  onLink: (link: HostLink, again: boolean) => void;
  helloWithinMs?: number;
}

/**
 * The host's upgrade at HOST_LINK_PATH. Refused (401, no socket) without a valid unspent ticket or redial token; closed (4401)
 * when the first frame is not `hello` for the task's run within 10 s.
 */
export async function handleHostUpgrade(wss: WebSocketServer, req: IncomingMessage, socket: Duplex, head: Buffer, d: HostUpgradeDeps): Promise<void> {
  const refuse = (code: number): void => {
    socket.write(`HTTP/1.1 ${code} Refused\r\nConnection: close\r\n\r\n`);
    socket.destroy();
  };
  const auth = linkAuthOf(req);
  if (!auth || (auth.kind === "redial" && !d.redial)) return refuse(401);
  const task = await (auth.kind === "ticket" ? d.claim(auth.secret) : d.redial!(auth.secret)).catch(() => null);
  if (!task) return refuse(401);
  wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
    const timer = setTimeout(() => ws.close(4401, "no hello"), d.helloWithinMs ?? 10_000);
    timer.unref();
    ws.once("message", (data) => {
      clearTimeout(timer);
      const m = parseLinkFrame(zHostUp, data as Buffer);
      if (!m || m.t !== "hello" || m.run_id !== task.runId) return ws.close(4401, "bad hello");
      d.onLink(new HostLink(task, ws as unknown as LinkSocket), auth.kind === "redial");
    });
  });
}
