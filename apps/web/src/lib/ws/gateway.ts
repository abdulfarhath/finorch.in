/**
 * Extension WebSocket gateway (B4.2, docs/11 T3, apps/extension/CONTRACT.md "WebSocket").
 *
 * Upgrade on `/ws?token=<jwt>`: Origin must equal EXTENSION_ORIGIN (else HTTP 403, no socket). Then the socket
 * opens and is closed at once with 4001 (JWT bad, expired or used), 4003 (device not active) or 4004 (run
 * missing or finished). Every frame passes JSON.parse + zExtMessage, must carry this run's `run_id`, and a `seq`
 * strictly above the last one on this connection (else close 4400). One live socket per run: a new one closes
 * the old with 1000, so a second device forgets the run instead of fighting over it.
 *
 * One process only: the run loop (engine/loop.ts) runs in the process that holds the run's socket, and run status
 * changes reach it through in-process listeners (lib/runs.ts). A second app process is NOT supported. It fails safe:
 * a process takes a Postgres session advisory lock per run before it accepts that run's socket, so a socket for a run
 * that another live process holds is closed with 4001 (the extension retries with a new JWT). The lock goes with the
 * process (its DB session ends), so a restarted app takes the run back at once.
 *
 * Frames are never logged: `do` carries the real value (B4.4).
 * State lives on globalThis: server.ts loads this file through tsx, while route code bundled by Next may
 * import it again for sendToRun / setRunHandler; both copies must share one connection map.
 */
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { RawData, WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import { eq, isTerminal, runs, withUser, type Db } from "@orchesh/db";
import { type ExtMessage, zExtMessage } from "@orchesh/shared";
import { appDb, dbFor } from "../db";
import { isDeviceActive, onDeviceRevoked } from "../device";
import { onRunStatus } from "../runs";
import { type RunClaims, verifyRunJwt } from "./jwt";

export const CLOSE = { done: 1000, badJwt: 4001, revoked: 4003, notActive: 4004, protocol: 4400 } as const;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** Extension -> server frames handed to the run handler. */
export type InFrame = Extract<ExtMessage, { t: "snapshot" | "result" | "gate" | "continue" }>;
/** Server -> extension frames; the gateway adds `run_id` and `seq`. */
export type OutFrame = DistributiveOmit<Extract<ExtMessage, { t: "do" | "gate" }>, "run_id" | "seq">;

/** Registered by the outer loop (B4.3). `raw` = the parsed frame before zod stripped extra keys (e.g. `epoch`). */
export interface RunHandler {
  /** A socket for the run opened (start or reconnect): send `do` WAIT wait_ms 0 to get a snapshot. */
  onOpen(runId: string): void | Promise<void>;
  onFrame(runId: string, msg: InFrame, raw: Record<string, unknown>): void | Promise<void>;
}

type Conn = { ws: WebSocket; runId: string; deviceId: string; inSeq: number; outSeq: number };

// shortcut: connections live in this process only (one app process in v1; a second one is refused per run by the advisory lock below) — upgrade: sticky routing by run_id, or Postgres LISTEN/NOTIFY to reach the process that holds the socket.
type GatewayState = {
  conns: Map<string, Conn>;
  handler?: RunHandler;
  /** Runs whose advisory lock this process holds, on `lockConn`. */
  held: Set<string>;
  lockConn?: Promise<PoolClient>;
};
const g = globalThis as unknown as { orcheshWs?: GatewayState };
const state: GatewayState = (g.orcheshWs ??= { conns: new Map(), held: new Set() });

/** pg PoolClient (the last `connect` overload is the callback form, so it is read from its callback). */
type PoolClient = NonNullable<Parameters<Parameters<Db["$client"]["connect"]>[0]>[1]>;
const lockKey = (runId: string) => `orchesh:run-socket:${runId}`;

/** The one jobs-pool session that holds this process's run locks. If it drops, every lock is gone: close all sockets. */
function lockConn(): Promise<PoolClient> {
  return (state.lockConn ??= dbFor("JOBS_DATABASE_URL").$client.connect().then((c) => {
    c.on("error", () => {
      state.lockConn = undefined;
      state.held.clear();
      c.release(true);
      for (const conn of state.conns.values()) conn.ws.close(CLOSE.badJwt, "lock lost"); // reconnect = lock again
    });
    return c;
  }, (e: unknown) => {
    state.lockConn = undefined;
    throw e;
  }));
}

/** True when this process holds (or now took) the run's socket lock. False: another process holds the run. */
async function lockRun(runId: string): Promise<boolean> {
  if (state.held.has(runId)) return true;
  const c = await lockConn();
  const { rows } = await c.query<{ ok: boolean }>("select pg_try_advisory_lock(hashtextextended($1, 0)) as ok", [lockKey(runId)]);
  if (!rows[0]?.ok) return false;
  state.held.add(runId);
  return true;
}

function unlockRun(runId: string): void {
  if (!state.held.delete(runId)) return;
  void lockConn()
    .then((c) => c.query("select pg_advisory_unlock(hashtextextended($1, 0))", [lockKey(runId)]))
    .catch(() => undefined); // session gone: the lock went with it
}

export function setRunHandler(handler: RunHandler): void {
  state.handler = handler;
}

/** Sends one frame on the run's socket with the next outgoing seq. False when no socket is open or the frame is invalid. */
export function sendToRun(runId: string, frame: OutFrame, extra: Record<string, unknown> = {}): boolean {
  const c = state.conns.get(runId);
  if (!c || c.ws.readyState !== c.ws.OPEN) return false;
  const seq = c.outSeq + 1;
  const msg = zExtMessage.safeParse({ ...frame, run_id: runId, seq });
  if (!msg.success) return false;
  c.outSeq = seq;
  // Extras (epoch, value, wait_ms, step_id, ...) go first so they cannot override schema keys or seq.
  c.ws.send(JSON.stringify({ ...extra, ...msg.data, seq }));
  return true;
}

/** Closes the run's socket (1000 run finished, 4004 run not active). */
export function closeRun(runId: string, code: number): void {
  state.conns.get(runId)?.ws.close(code);
}

/** Runs a handler call without letting a throw or rejection reach the socket. Logs the run id only. */
function call(runId: string, fn: () => void | Promise<void>): void {
  Promise.resolve()
    .then(fn)
    .catch((e: unknown) => console.error(`ws: run handler failed for run ${runId}:`, e instanceof Error ? e.name : "error"));
}

const zSeq = z.object({ seq: z.int().min(1) });

// Trust boundary: invalid JSON, schema failures, other runs and server-only frame types are dropped.
function receive(c: Conn, data: RawData, isBinary: boolean): void {
  if (isBinary) return;
  let raw: unknown;
  try {
    raw = JSON.parse(data.toString());
  } catch {
    return;
  }
  const msg = zExtMessage.safeParse(raw);
  const seq = zSeq.safeParse(raw);
  if (!msg.success || !seq.success || msg.data.run_id !== c.runId) return;
  if (seq.data.seq <= c.inSeq) return c.ws.close(CLOSE.protocol, "seq");
  c.inSeq = seq.data.seq;
  const m = msg.data;
  if (m.t === "do") return;
  const handler = state.handler;
  if (handler) call(c.runId, () => handler.onFrame(c.runId, m, raw as Record<string, unknown>));
}

function attach(ws: WebSocket, claims: RunClaims): void {
  const c: Conn = { ws, runId: claims.run_id, deviceId: claims.ext_session_id, inSeq: 0, outSeq: 0 };
  state.conns.get(c.runId)?.ws.close(CLOSE.done, "replaced");
  state.conns.set(c.runId, c);
  ws.on("message", (data, isBinary) => receive(c, data, isBinary));
  ws.on("error", () => ws.terminate());
  ws.on("close", () => {
    if (state.conns.get(c.runId) !== c) return; // replaced: the new socket keeps the lock
    state.conns.delete(c.runId);
    unlockRun(c.runId);
  });
  // shortcut: no server ping; a dead TCP socket stays in the map until the extension reconnects and replaces it — upgrade: ws.ping() every 30 s and terminate on a missed pong.
  const handler = state.handler;
  if (handler) call(c.runId, () => handler.onOpen(c.runId));
}

/** Claims, or the close code to send. Each token is consumed here even when a later check fails. */
async function admit(token: string): Promise<RunClaims | number> {
  const claims = token && token.length <= 4096 ? await verifyRunJwt(token) : null;
  if (!claims) return CLOSE.badJwt;
  if (!(await isDeviceActive(claims.ext_session_id))) return CLOSE.revoked;
  const [run] = await withUser(appDb(), claims.user_id, (tx) =>
    tx.select({ status: runs.status }).from(runs).where(eq(runs.id, claims.run_id)).limit(1),
  );
  if (!run || isTerminal(run.status)) return CLOSE.notActive;
  return (await lockRun(claims.run_id)) ? claims : CLOSE.badJwt; // another process holds this run (see header)
}

async function upgrade(wss: WebSocketServer, req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
  socket.on("error", () => socket.destroy());
  const want = process.env.EXTENSION_ORIGIN; // unset fails closed
  if (!want || req.headers.origin !== want) {
    socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    return;
  }
  const token = new URL(req.url ?? "/", "http://localhost").searchParams.get("token") ?? "";
  const result = await admit(token);
  wss.handleUpgrade(req, socket, head, (ws) => {
    if (typeof result === "number") ws.close(result);
    else attach(ws, result);
  });
}

/**
 * Wires the gateway once (server.ts). Returns the `upgrade` handler for `/ws`.
 * Revoked device -> its sockets close with 4003. Run done / failed / stopped -> its socket closes with 1000.
 */
export function startGateway(wss: WebSocketServer): (req: IncomingMessage, socket: Duplex, head: Buffer) => void {
  onDeviceRevoked((deviceId) => {
    for (const c of state.conns.values()) if (c.deviceId === deviceId) c.ws.close(CLOSE.revoked);
  });
  onRunStatus((runId, status) => {
    if (isTerminal(status)) closeRun(runId, CLOSE.done);
  });
  // A DB error or a dropped socket during the checks ends the attempt; the extension retries with a new JWT.
  return (req, socket, head) => void upgrade(wss, req, socket, head).catch(() => socket.destroy());
}
