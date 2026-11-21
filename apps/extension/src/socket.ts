// WebSocket client for one run (docs/11 T3, worker sleep). Run state lives on the server; this keeps only the
// open socket and per-connection seq counters in memory. A sleeping worker loses the socket; the next wake
// (alarm tick, side panel, browser start) reconnects with a fresh per-run JWT and the server resumes the run
// at its last confirmed step.
// shortcut: no heartbeat frame (zExtMessage has none), so in a silent wait the worker may sleep and the 30 s tick alarm reconnects — upgrade: add a `ping` frame to ext-messages.schema.json and send it every 20 s while a run is open
import { type ExtMessage, zExtMessage } from "@orchesh/shared";
import { WS_ORIGIN } from "./config.ts";
import { type Conn, authFetch, drop, getSession, setSession } from "./device.ts";
import { zFrameSeq, zRunToken } from "./messages.ts";

/** Close codes. Server: 1000 run over, 4001 JWT bad/expired (retry), 4003 device revoked, 4004 run not active. */
const CLOSE = { done: 1000, revoked: 4003, notActive: 4004, protocol: 4400 } as const;
const MAX_DELAY_MS = 30_000;

/** Server -> extension frames acted on here; any other valid frame type is ignored. */
export type ServerFrame = Extract<ExtMessage, { t: "do" | "gate" }>;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type OutFrame = DistributiveOmit<ExtMessage, "run_id" | "seq">;

let ws: WebSocket | null = null;
let runId: string | null = null;
let connecting = false;
let retry: ReturnType<typeof setTimeout> | undefined;
let failures = 0;
let inSeq = 0;
let outSeq = 0;
let onFrame: (msg: ServerFrame, raw: Record<string, unknown>) => void = () => undefined;

/**
 * Receives validated, in-order server frames. B5.4 registers the `do` executor, B5.5 the `gate` side panel view.
 * `raw` is the parsed frame before zod stripped keys the schema lacks (CONTRACT.md `do` extras: value, epoch...).
 */
export function setFrameHandler(handler: (msg: ServerFrame, raw: Record<string, unknown>) => void): void {
  onFrame = handler;
}

function setConn(conn: Conn): Promise<void> {
  return setSession({ conn });
}

/** Close the socket and cancel retries without touching storage (logout, run switch). */
export function stop(): void {
  clearTimeout(retry);
  retry = undefined;
  failures = 0;
  const old = ws;
  ws = null;
  runId = null;
  old?.close(CLOSE.done);
}

/** The run is over or no longer this device's: forget it. */
async function endRun(): Promise<void> {
  stop();
  await chrome.storage.session.remove(["runId", "conn"]);
}

function scheduleRetry(): void {
  failures += 1;
  const delay = Math.min(MAX_DELAY_MS, 1000 * 2 ** (failures - 1));
  void setConn("retrying");
  retry = setTimeout(() => {
    retry = undefined;
    void ensureConnected();
  }, delay);
}

/** Open the socket for the active run if there is one and none is open or pending. Safe to call on every wake. */
export async function ensureConnected(): Promise<void> {
  if (ws || connecting || retry) return;
  connecting = true;
  try {
    const s = await getSession();
    if (!s.device || !s.runId) return;
    const id = s.runId;
    await setConn("connecting");
    const res = await authFetch(`/api/extension/runs/${encodeURIComponent(id)}/token`, "POST");
    if (res?.status === 401) return; // authFetch dropped the device
    if (res && [403, 404, 409, 410].includes(res.status)) return void (await endRun());
    const body = res?.ok ? zRunToken.safeParse(await res.json().catch(() => null)) : null;
    if ((await getSession()).runId !== id) return; // run changed or logged out while fetching
    if (!body?.success) return scheduleRetry();
    open(id, body.data.jwt);
  } finally {
    connecting = false;
  }
}

function open(id: string, jwt: string): void {
  const sock = new WebSocket(`${WS_ORIGIN}/ws?token=${encodeURIComponent(jwt)}`);
  ws = sock;
  runId = id;
  inSeq = 0;
  outSeq = 0;
  sock.onopen = () => {
    if (sock !== ws) return;
    failures = 0;
    void setConn("open");
  };
  sock.onmessage = (ev: MessageEvent) => {
    if (sock === ws) receive(sock, id, ev.data);
  };
  sock.onclose = (ev: CloseEvent) => {
    if (sock !== ws) return; // closed by us
    ws = null;
    if (ev.code === CLOSE.done || ev.code === CLOSE.notActive) void endRun();
    else if (ev.code === CLOSE.revoked) void drop();
    else scheduleRetry(); // network drop, server restart, 4001 expired JWT, 4400 after a bad frame
  };
}

// Trust boundary: parse, validate, check run and seq. Bad or unknown frames are dropped; replay or reorder closes.
function receive(sock: WebSocket, id: string, data: unknown): void {
  if (typeof data !== "string") return;
  let raw: unknown;
  try {
    raw = JSON.parse(data);
  } catch {
    return;
  }
  const msg = zExtMessage.safeParse(raw);
  const seq = zFrameSeq.safeParse(raw);
  if (!msg.success || !seq.success || msg.data.run_id !== id) return;
  if (seq.data.seq <= inSeq) return sock.close(CLOSE.protocol, "seq");
  inSeq = seq.data.seq;
  if (msg.data.t === "do" || msg.data.t === "gate") onFrame(msg.data, raw as Record<string, unknown>);
}

/**
 * Send one frame for the active run with the next outgoing seq. False when not connected or the frame is invalid.
 * `extra` = numeric keys the schema lacks (like `seq`), e.g. `epoch` on `snapshot`; they cannot override schema keys.
 */
export function send(frame: OutFrame, extra: Record<string, number> = {}): boolean {
  if (!ws || ws.readyState !== WebSocket.OPEN || !runId) return false;
  const seq = outSeq + 1;
  const msg = zExtMessage.safeParse({ ...frame, run_id: runId, seq });
  if (!msg.success) return false;
  outSeq = seq;
  ws.send(JSON.stringify({ ...extra, ...msg.data, seq }));
  return true;
}

/** A run started in the app (or the app re-announced it): make it the active run and connect. */
export async function startRun(id: string): Promise<void> {
  const s = await getSession();
  if (s.runId !== id) {
    stop();
    await setSession({ runId: id });
  }
  await ensureConnected();
}
