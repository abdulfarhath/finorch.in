/**
 * D-rev24 (1): one client id per user press (side panel continue / control / [Yes]). It is set once, when the frame is
 * made, and kept with the frame in the outbox, so a resend after a reconnect carries the same id (the server runs the
 * press once), while a new press after a reconnect has a new id (never taken for a duplicate: the socket's seq starts
 * again at 1 on every open). Ids only, never page content or a value.
 */
const PRESS_FRAMES: ReadonlySet<string> = new Set(["continue", "control", "approve"]);

/** A fresh press id (letters, digits, dashes). */
export const newPressId = (): string => crypto.randomUUID();

/** The frame with a press id when it is a user press without one; any other frame unchanged. */
export function withPressId<F extends { t: string }>(frame: F, make: () => string = newPressId): F | (F & { press_id: string }) {
  if (!PRESS_FRAMES.has(frame.t) || "press_id" in frame) return frame;
  return { ...frame, press_id: make() };
}
