import assert from "node:assert/strict";
import { test } from "node:test";
import { RULES_MAX } from "@orchesh/shared";
import { rulesFromRows } from "./save-rules";

test("rows become signed-shape rules with server ids", () => {
  const r = rulesFromRows({
    failure: [{ text: " No records found ", outcome: "nothing to download" }],
    check: [{ text: "Acknowledgement number", role: "text" }, { text: "Paid", state: "disabled" }],
  });
  assert.ok(r.ok);
  if (r.ok) {
    assert.deepEqual(r.rules, {
      v: 1,
      failure: [{ id: "f1", when: { text: "No records found" }, outcome: "nothing to download" }],
      check: [{ id: "c1", expect: { text: "Acknowledgement number", role: "text" } }, { id: "c2", expect: { text: "Paid", state: "disabled" } }],
    });
  }
});
test("empty rows are an empty rule set", () => {
  const r = rulesFromRows({ failure: [], check: [] });
  assert.ok(r.ok);
});
test("untrusted rows are refused: empty text, unknown role or state, extra keys, no outcome, too many", () => {
  const bad: unknown[] = [
    { failure: [], check: [{ text: "  " }] },
    { failure: [], check: [{ text: "x", role: "div" }] },
    { failure: [], check: [{ text: "x", state: "weird" }] },
    { failure: [], check: [{ text: "x", id: "evil" }] },
    { failure: [{ text: "x", outcome: "" }], check: [] },
    { failure: [], check: Array.from({ length: RULES_MAX + 1 }, () => ({ text: "x" })) },
    { check: [] }, null, "x",
  ];
  for (const b of bad) assert.equal(rulesFromRows(b).ok, false, JSON.stringify(b)?.slice(0, 60));
});
