/**
 * loop 4.4: Home loads only the messages from the last order on (no delete). `loadThread`
 * (`orchestrator-chat.ts`) applies `fromLastOrder` to its query rows, newest first; the rows here have that shape.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fromLastOrder } from "./thread-window";

interface Row { id: number; role: "user" | "assistant"; card: Record<string, unknown>; at: Date }
const row = (id: number, role: Row["role"], order = false): Row => ({
  id, role, at: new Date(Date.UTC(2026, 10, 30, 10, id)),
  card: { t: "text", v: 1, data: { markdown: `m${id}` }, by: "code", tok: 0, ...(order ? { order: true } : {}) },
});
const newestFirst = (rows: Row[]) => [...rows].sort((a, b) => b.at.getTime() - a.at.getTime());

test("the loader returns no message older than the newest order", () => {
  const rows = newestFirst([
    row(1, "user", true), row(2, "assistant"), row(3, "user"), // first order, reply, an answer
    row(4, "user", true), row(5, "assistant"), row(6, "user"), // second order, reply, an answer
  ]);
  const kept = fromLastOrder(rows);
  const newestOrder = rows.find((r) => r.card.order === true)!;
  assert.ok(kept.every((r) => r.at >= newestOrder.at));
  assert.deepEqual(kept.map((r) => r.id).reverse(), [4, 5, 6]);
});

test("a user message that is not an order (an answer) does not cut the thread", () => {
  const kept = fromLastOrder(newestFirst([row(1, "user", true), row(2, "assistant"), row(3, "user")]));
  assert.deepEqual(kept.map((r) => r.id).reverse(), [1, 2, 3]);
});

test("a chat with no marked order (from before loop 4.4) starts at its newest user message", () => {
  const kept = fromLastOrder(newestFirst([row(1, "user"), row(2, "assistant"), row(3, "user"), row(4, "assistant")]));
  assert.deepEqual(kept.map((r) => r.id).reverse(), [3, 4]);
});

test("a chat with no user message at all shows what it has", () => {
  const kept = fromLastOrder(newestFirst([row(1, "assistant"), row(2, "assistant")]));
  assert.deepEqual(kept.map((r) => r.id).reverse(), [1, 2]);
});
