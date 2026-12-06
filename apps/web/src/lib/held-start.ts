/**
 * D-97: a training start held for a new site's rule confirm, keyed by user + host (server memory, 30 min). The chat
 * actions hold and resume it; the site check reads it so the rule card says what "allow" does next (A5).
 */
// shortcut: the held start lives in server memory for 30 min (lost on a server restart: the user presses start training again) — upgrade: a pending_start jsonb on chats, written here and cleared on resume
const PENDING_MS = 30 * 60_000;
type Held = { chatId: string; input: unknown; at: number };
const gp = globalThis as unknown as { orcheshPendingStart?: Map<string, Held> };
const pendingStarts = (gp.orcheshPendingStart ??= new Map());
const keyOf = (userId: string, host: string) => `${userId}|${host.toLowerCase()}`;

export function holdStart(userId: string, host: string, chatId: string, input: unknown): void {
  const now = Date.now();
  for (const [k, v] of pendingStarts) if (v.at + PENDING_MS < now) pendingStarts.delete(k);
  pendingStarts.set(keyOf(userId, host), { chatId, input, at: now });
}

/** The start held for `host` (in `chatId` when given), or null. Does not remove it. */
export function heldStart(userId: string, host: string, chatId?: string): Held | null {
  const h = pendingStarts.get(keyOf(userId, host));
  if (!h || h.at + PENDING_MS < Date.now() || (chatId !== undefined && h.chatId !== chatId)) return null;
  return h;
}

/** Removes and returns the start held for `host` in `chatId` (once: a second confirm starts nothing). */
export function takeHeldStart(userId: string, host: string, chatId: string): Held | null {
  const h = heldStart(userId, host, chatId);
  if (h) pendingStarts.delete(keyOf(userId, host));
  return h;
}

/** D-rev22 (4): a start is held in `chatId` (any site): the chat waits on its rule card (controller state "starting"). */
export function hasHeldStartIn(userId: string, chatId: string): boolean {
  const now = Date.now();
  for (const [k, v] of pendingStarts) if (k.startsWith(`${userId}|`) && v.chatId === chatId && v.at + PENDING_MS >= now) return true;
  return false;
}

/** Review fix 8 / M6 E1: "new chat" closes the old chat: every start held there for this user is dropped (none resumes later). */
export function dropHeldStarts(userId: string, chatId: string): void {
  for (const [k, v] of pendingStarts) if (k.startsWith(`${userId}|`) && v.chatId === chatId) pendingStarts.delete(k);
}

/** A2: a second start of the same task this soon after the first is a repeat click, not a new order. */
export const REPEAT_MS = 30_000;

/**
 * A2 / D-118: true when `taskText` is the task of the held start `h` and `h` was held less than REPEAT_MS ago: a
 * double click on the same "start training" button. A new order (other words, or the same words later) is false.
 */
// shortcut: a repeat click is told from a new order by the same task text within 30 s, not by the card that was clicked — upgrade: the teach card sends its message id and the held start keeps it
export function sameStartAgain(h: { input: unknown; at: number } | null, taskText: string, now = Date.now()): boolean {
  return !!h && now - h.at < REPEAT_MS && (h.input as { taskText?: unknown } | null)?.taskText === taskText;
}
