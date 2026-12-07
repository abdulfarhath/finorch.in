// WebSocket client for one run (docs/11 T3, worker sleep). Run state lives on the server; this keeps only the
// open socket and per-connection seq counters in memory. A sleeping worker loses the socket; the next wake
// (alarm tick, side panel, browser start) reconnects with a fresh per-run JWT and the server resumes the run
// at its last confirmed step. Frames the user caused (continue, manual_step, control) are never lost to a closed
// socket: they wait in storage.session `outbox` and go out first on the next open.
// shortcut: no heartbeat frame (the kit schema has none), so in a silent wait the worker may sleep and the 30 s tick alarm reconnects — upgrade: add a `ping` frame to ext-messages.schema.json and send it every 20 s while a run is open
import { withPressId } from "./press-id.ts";
import { z } from "zod";
import { EXT_BUILD, WS_ORIGIN } from "./config.ts";
import { type Conn, authFetch, drop, getSession, setSession } from "./device.ts";
import { zFrameSeq, zRunToken } from "./messages.ts";
import { type OutFrame, PROTOCOL_VERSION, type ServerFrame, zClientFrame, zServerFrame } from "@orchesh/shared";

/** Close codes. Server: 1000 run over, 4001 JWT bad/expired (retry), 4003 device revoked, 4004 run not active. */
const CLOSE = { done: 1000, revoked: 4003, notActive: 4004, protocol: 4400 } as const;
const MAX_DELAY_MS = 30_000;
const OUTBOX_KEY = "outbox";
const OUTBOX_MAX = 20;

export type { OutFrame, ServerFrame };

let ws: WebSocket | null = null;
let runId: string | null = null;
let connecting = false;
let retry: ReturnType<typeof setTimeout> | undefined;
let failures = 0;
let inSeq = 0;
let outSeq = 0;
let onFrame: (msg: ServerFrame, raw: Record<string, unknown>) => void = () => undefined;
let onOpen: (runId: string) => void = () => undefined;

/**
 * Receives validated, in-order server frames. `raw` is the parsed frame before zod stripped keys the schema
 * lacks (CONTRACT.md `do` extras: value, epoch...).
 */
export function setFrameHandler(handler: (msg: ServerFrame, raw: Record<string, unknown>) => void): void {
  onFrame = handler;
}

/** Called after each socket open, once the outbox is flushed (the worker re-announces an open gate). */
export function setOpenHandler(handler: (runId: string) => void): void {
  onOpen = handler;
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
  await chrome.storage.session.remove(["runId", "conn", OUTBOX_KEY]);
  await setSession({ lastActivity: Date.now() }); // A4: the idle clock starts when the run ends, not before it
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
    // A4: the first frame says which protocol and build this is; the server refuses runs of another protocol.
    send({ t: "hello", protocol: PROTOCOL_VERSION, build: EXT_BUILD });
    void flushOutbox(id).then(() => (sock === ws ? onOpen(id) : undefined));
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
  const msg = zServerFrame.safeParse(raw);
  const seq = zFrameSeq.safeParse(raw);
  if (!msg.success || !seq.success || msg.data.run_id !== id) return;
  if (seq.data.seq <= inSeq) return sock.close(CLOSE.protocol, "seq");
  inSeq = seq.data.seq;
  onFrame(msg.data, raw as Record<string, unknown>);
}

/** Send one frame for the active run with the next outgoing seq. False when not connected or the frame is invalid. */
export function send(frame: OutFrame): boolean {
  if (!ws || ws.readyState !== WebSocket.OPEN || !runId) return false;
  const seq = outSeq + 1;
  const msg = zClientFrame.safeParse({ ...frame, run_id: runId, seq });
  if (!msg.success) return false;
  outSeq = seq;
  ws.send(JSON.stringify(msg.data));
  return true;
}

// Frames the user caused. Value-free (manual_step carries a value name or `unmatched`, never the typed text).
const zOutbox = z.object({ runId: z.string(), frames: z.array(z.record(z.string(), z.unknown())).max(OUTBOX_MAX) });

/** Send now, or keep it for the next open of this run's socket (worker asleep, network drop). */
export async function sendDurable(id: string, raw: OutFrame): Promise<void> {
  // D-rev24 (1): a user press gets its id here, once; the outbox keeps it with the frame (a resend is the same press).
  const frame = withPressId(raw) as OutFrame;
  if (runId === id && send(frame)) return;
  const got = zOutbox.safeParse((await chrome.storage.session.get(OUTBOX_KEY))[OUTBOX_KEY]);
  const frames = got.success && got.data.runId === id ? got.data.frames : [];
  await chrome.storage.session.set({ [OUTBOX_KEY]: { runId: id, frames: [...frames, frame].slice(-OUTBOX_MAX) } });
  void ensureConnected();
}

async function flushOutbox(id: string): Promise<void> {
  const got = zOutbox.safeParse((await chrome.storage.session.get(OUTBOX_KEY))[OUTBOX_KEY]);
  await chrome.storage.session.remove(OUTBOX_KEY);
  if (!got.success || got.data.runId !== id) return;
  for (const f of got.data.frames) send(f as OutFrame); // send() validates each one again
}

/** A run started in the app (or the app re-announced it): make it the active run and connect. */
export async function startRun(id: string): Promise<void> {
  const s = await getSession();
  if (s.runId !== id) {
    stop();
    await chrome.storage.session.remove(OUTBOX_KEY);
    await setSession({ runId: id });
  }
  await ensureConnected();
}
