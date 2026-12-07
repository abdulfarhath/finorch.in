// A4 (D-core3-a4-5): the idle logout (T6), pure so a test can run it without the browser or the build defines.
// The 30-minute clock counts the user's idleness, not a run's length: while the extension holds a live run
// (`runId` in the session: set at start, removed when the run ends or is stopped) the device is never idle. A run
// that took longer than 30 minutes of the user's silence used to drop the device mid-run (06:53 device.expired).
export const IDLE_MS = 30 * 60_000;

export interface IdleSession {
  device?: unknown;
  lastActivity?: number;
  runId?: string;
}

export function idleExpired(s: IdleSession, now = Date.now()): boolean {
  if (s.runId !== undefined) return false;
  return s.device !== undefined && (s.lastActivity ?? 0) + IDLE_MS < now;
}
