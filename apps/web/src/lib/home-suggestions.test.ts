/**
 * loop 8.4 (SPEC-2 §3.4 d): Home empty state shows up to 4 suggestion cards: saved subagents first (most
 * recent run first), then examples.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { pickSuggestions, type SavedSubagent } from "./home-suggestions";

const saved = (n: number, lastRunAt: string | null): SavedSubagent => ({
  subagentId: `s${n}`, agentId: `a${n}`, name: `Sub ${n}`, agentName: `Agent ${n}`, lastRunAt,
});
const examples = ["e1", "e2", "e3", "e4", "e5"];

test("at most 4 suggestions", () => {
  assert.equal(pickSuggestions([], examples).length, 4);
  const many = [1, 2, 3, 4, 5, 6].map((n) => saved(n, null));
  assert.equal(pickSuggestions(many, examples).length, 4);
  assert.ok(pickSuggestions(many, examples).every((s) => s.kind === "subagent"));
});

test("saved subagents come first, newest run first, then examples", () => {
  const out = pickSuggestions(
    [saved(1, null), saved(2, "2026-11-01T00:00:00Z"), saved(3, "2026-11-20T00:00:00Z")],
    examples,
  );
  assert.deepEqual(out.map((s) => (s.kind === "subagent" ? s.subagentId : s.text)), ["s3", "s2", "s1", "e1"]);
});

test("no saved subagents: examples only, no duplicates or blanks", () => {
  const out = pickSuggestions([], ["e1", " ", "e1", "e2"]);
  assert.deepEqual(out.map((s) => s.kind === "example" && s.text), ["e1", "e2"]);
});
