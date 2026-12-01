/**
 * loop 4.4 (SIMPLIFY_BRIEF 1.4): Home shows the task in progress only, the messages from the last order on.
 * Older messages are not loaded; they stay in the table (no delete).
 *
 * An order is the user message `placeOrder` stores with `order: true` in its card JSON. Answers, site replies and
 * words typed while a run waits are user messages too, but not orders. A chat with no marked order (messages from
 * before loop 4.4) starts at its newest user message, so an old chat never loads its whole history onto Home.
 */
export const ORDER_MARK = "order";

/** True when a stored card JSON is a marked order. */
export function isOrder(card: unknown): boolean {
  return typeof card === "object" && card !== null && (card as Record<string, unknown>)[ORDER_MARK] === true;
}

/** `rows` newest first (the loader's query order): keeps the newest order and everything after it. */
export function fromLastOrder<T extends { card: unknown; role?: string }>(rows: T[]): T[] {
  let i = rows.findIndex((r) => isOrder(r.card));
  if (i < 0) i = rows.findIndex((r) => r.role === "user");
  return i < 0 ? rows : rows.slice(0, i + 1);
}
