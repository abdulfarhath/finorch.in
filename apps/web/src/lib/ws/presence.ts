/**
 * D-startcard6 (SHORTCUTS 415 closed): is the user's own Chrome connected? The WebSocket gateway knows when an extension's run
 * socket is up and how it ended; it keeps that here (in this process) and on the device's row (extension_sessions.socket_state,
 * socket_at, 0050), so a process that does not hold the socket knows too. The start card reads `chromeConnected`:
 *  1. a socket of one of the user's own devices is up in this process: connected;
 *  2. a device row says `open` and its holder refreshed last_seen within SOCKET_FRESH_MS: connected (a socket on another process);
 *  3. a device whose last socket DROPPED (1001 going away, 1005, 1006: the Chrome closed or lost its network) and that has not
 *     been seen since: not connected, however recent;
 *  4. otherwise (no socket seen yet, a clean close, an `open` whose holder went silent): seen in the last EXTENSION_SEEN_MS.
 * The extension opens a socket only while it runs a task, so between runs rule 4 is what is left (a clean close says the
 * Chrome was there; it drops itself after 30 idle min, A-28).
 * Only device ids and times are kept; nothing of the frames.
 */
import { eq, extensionSessions, inArray, type Db } from "@orchesh/db";

/** The 30 min rule (rule 4): a paired device of the user's own seen this lately. */
export const EXTENSION_SEEN_MS = 30 * 60_000;
/** The process holding a socket refreshes its device's last_seen this often. */
export const PRESENCE_BEAT_MS = 30_000;
/** An `open` row counts while its last_seen is this fresh (three beats). */
export const SOCKET_FRESH_MS = 90_000;

export type SocketState = "open" | "closed" | "dropped";

/** How a socket's close code reads: 1000 and the app's own codes (4xxx) are clean; anything else is a drop. */
export function endState(code: number | undefined): Exclude<SocketState, "open"> {
  return code === 1000 || (code !== undefined && code >= 4000 && code <= 4999) ? "closed" : "dropped";
}

export interface DevicePresence {
  id: string;
  lastSeen: Date | null;
  socketState: SocketState | null;
  socketAt: Date | null;
}

/** The verdict (rules 1 to 4 above) for the user's own active devices. `openHere`: their devices with a socket up in this process. */
export function chromeConnected(rows: DevicePresence[], openHere: ReadonlySet<string>, now: Date): boolean {
  const t = now.getTime();
  if (rows.some((r) => openHere.has(r.id))) return true;
  if (rows.some((r) => r.socketState === "open" && !!r.lastSeen && t - r.lastSeen.getTime() <= SOCKET_FRESH_MS)) return true;
  return rows.some((r) => {
    if (!r.lastSeen || t - r.lastSeen.getTime() >= EXTENSION_SEEN_MS) return false;
    const droppedSince = r.socketState === "dropped" && !!r.socketAt && r.lastSeen.getTime() <= r.socketAt.getTime();
    return !droppedSince;
  });
}

// Kept on globalThis: server.ts loads the gateway through tsx while route code bundled by Next imports this file again.
type Reg = { open: Map<string, { userId: string; n: number }>; writes: Map<string, Promise<void>> };
const g = globalThis as unknown as { orcheshPresence?: Reg };
const reg: Reg = (g.orcheshPresence ??= { open: new Map(), writes: new Map() });

/** The user's devices with a socket up in this process. */
export function openDevicesOf(userId: string): Set<string> {
  const out = new Set<string>();
  for (const [id, d] of reg.open) if (d.userId === userId && d.n > 0) out.add(id);
  return out;
}

/** Writes of one device in order (an open and the close of the socket it replaced never cross). */
function inOrder(deviceId: string, fn: () => Promise<unknown>): Promise<void> {
  const p = (reg.writes.get(deviceId) ?? Promise.resolve()).then(fn).then(() => undefined, () => undefined);
  reg.writes.set(deviceId, p);
  void p.then(() => {
    if (reg.writes.get(deviceId) === p) reg.writes.delete(deviceId);
  });
  return p;
}

/** The gateway attached a socket of this device. */
export function socketOpened(db: Db, deviceId: string, userId: string, now = new Date()): Promise<void> {
  const d = reg.open.get(deviceId);
  reg.open.set(deviceId, { userId, n: (d?.n ?? 0) + 1 });
  return inOrder(deviceId, () => db.update(extensionSessions).set({ socketState: "open", socketAt: now, lastSeen: now }).where(eq(extensionSessions.id, deviceId)));
}

/** A socket of this device closed with `code`. The row moves only when no other socket of the device is up here. */
export function socketClosed(db: Db, deviceId: string, code: number | undefined, now = new Date()): Promise<void> {
  const d = reg.open.get(deviceId);
  if (d && --d.n > 0) return Promise.resolve();
  reg.open.delete(deviceId);
  return inOrder(deviceId, () => db.update(extensionSessions).set({ socketState: endState(code), socketAt: now }).where(eq(extensionSessions.id, deviceId)));
}

/** Every PRESENCE_BEAT_MS: the devices with a socket up here are still there (and `open`, should a crossed write have said otherwise). */
export async function presenceBeat(db: Db, now = new Date()): Promise<void> {
  const ids = [...reg.open.entries()].filter(([, d]) => d.n > 0).map(([id]) => id);
  if (!ids.length) return;
  await db.update(extensionSessions).set({ socketState: "open", lastSeen: now }).where(inArray(extensionSessions.id, ids));
}

/** Tests: forget this process's sockets. */
export function resetPresence(): void {
  reg.open.clear();
  reg.writes.clear();
}
