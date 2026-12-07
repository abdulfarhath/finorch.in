// EXT: `repeat` is optional on a recipe; an old recipe parses to the same bytes; a loop must point at real steps and a number param.
import assert from "node:assert/strict";
import { test } from "node:test";
import { zRecipe } from "./schemas";

const base = {
  format: 4, name: "t", domains: ["example.test"],
  params: [{ name: "contact", type: "text", required: true, fact: false }],
  start: { url: "https://example.test/", url_pattern: "https://example.test/*", reset: "reload" },
  pages: { p1: { url_pattern: "https://example.test/", landmarks: [{ role: "textbox", name: "Search" }] } },
  steps: [
    { id: "s01", intent: "type", page: "p1", target: { role: "textbox", label: ["Search"], name: "Search" }, op: "TYPE", gate: null, expect: { state: "filled", no_field_error: true }, idempotent: false, value: "session.contact", by: "ai", kind: "type", post: { kind: "type" } },
    { id: "s02", intent: "approve: click Send", page: "p1", target: { role: "button", label: ["Send"] }, gate: "SUBMIT", by: "gate", kind: "send", post: { kind: "send", contains: "{contact}" } },
  ],
  questions: [],
};
const stable = (o: unknown): string => JSON.stringify(o, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

test("an old recipe (no repeat) parses to the same bytes and gets no repeat key", () => {
  const p = zRecipe.parse(base);
  assert.equal(stable(p), stable(base));
  assert.ok(!("repeat" in p));
});

test("a loop over real steps with a number param parses", () => {
  const r = { ...base, params: [...base.params, { name: "repeat_count", type: "number", required: true, fact: false }], repeat: { from: "s01", to: "s02", count: "session.repeat_count" } };
  assert.deepEqual(zRecipe.parse(r).repeat, r.repeat);
});

test("a loop over a missing step, backwards, or with no count param is refused", () => {
  const params = [...base.params, { name: "repeat_count", type: "number", required: true, fact: false }];
  assert.ok(!zRecipe.safeParse({ ...base, params, repeat: { from: "s01", to: "s09", count: "session.repeat_count" } }).success);
  assert.ok(!zRecipe.safeParse({ ...base, params, repeat: { from: "s02", to: "s01", count: "session.repeat_count" } }).success);
  assert.ok(!zRecipe.safeParse({ ...base, repeat: { from: "s01", to: "s02", count: "session.repeat_count" } }).success);
});
