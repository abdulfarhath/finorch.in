/** Lane rules #11: the trail writer guard (nothing value-like is stored) and the retention cutoff. Pure, no database. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { guardTrail, trailCutoff, TrailError, TRAIL_LABEL_MAX } from "./trail.ts";

const ok = { action: "TYPE", outcome: "ok", target: "Search", valueName: "session.contact", ms: 12 };

test("a row with a value NAME passes and is stored as given", () => {
  assert.deepEqual(guardTrail(ok), { stepId: null, action: "TYPE", targetLabel: "Search", valueName: "session.contact", outcome: "ok", ms: 12, repairNote: null });
  assert.equal(guardTrail({ ...ok, valueName: "file.invoice" }).valueName, "file.invoice");
});

test("a value (anything that is not a name) is refused", () => {
  for (const v of ["chinnu", "Hi there", "session.", "session.Contact", "session.a b", "123456789012", "profile.pan", "session.x\nchinnu"])
    assert.throws(() => guardTrail({ ...ok, valueName: v }), TrailError, v);
});

test("action, outcome and note must be plain words, not free text", () => {
  assert.throws(() => guardTrail({ ...ok, action: "type chinnu" }), TrailError);
  assert.throws(() => guardTrail({ ...ok, outcome: "typed chinnu ok" }), TrailError);
  assert.throws(() => guardTrail({ ...ok, repairNote: "café\u0000" }), TrailError);
  assert.equal(guardTrail({ ...ok, repairNote: "failure: no_match" }).repairNote, "failure: no_match");
});

test("the target label is cut to the column length and tidied; empty becomes null", () => {
  assert.equal(guardTrail({ ...ok, target: "x".repeat(500) }).targetLabel?.length, TRAIL_LABEL_MAX);
  assert.equal(guardTrail({ ...ok, target: "  Find   a\nchat " }).targetLabel, "Find a chat");
  assert.equal(guardTrail({ ...ok, target: "   " }).targetLabel, null);
});

test("the writer input has no field for a value", () => {
  const row = guardTrail({ ...ok, value: "chinnu" } as never);
  assert.ok(!JSON.stringify(row).includes("chinnu"));
});

test("trailCutoff: days back from now; 0, negative or NaN = keep while the run exists", () => {
  const now = new Date("2026-12-08T12:00:00Z");
  assert.equal(trailCutoff(90, now, 90)?.toISOString(), "2026-09-09T12:00:00.000Z");
  assert.equal(trailCutoff(undefined, now, 30)?.toISOString(), "2026-11-08T12:00:00.000Z", "unset = the default");
  assert.equal(trailCutoff(0, now, 90), null);
  assert.equal(trailCutoff(-5, now, 90), null);
  assert.equal(trailCutoff(Number.NaN, now, 90), null);
  assert.equal(trailCutoff(1.9, now, 90)?.toISOString(), "2026-12-07T12:00:00.000Z");
});

test("a note and a label in any script are kept (curly quote, rupee sign, Hindi); control characters are not", () => {
  const note = "stopped: ‘कोई रिकॉर्ड’ ₹";
  assert.equal(guardTrail({ ...ok, repairNote: note }).repairNote, note);
  assert.throws(() => guardTrail({ ...ok, repairNote: "a\u0007b" }), TrailError);
  assert.throws(() => guardTrail({ ...ok, repairNote: "a\nb" }), TrailError);
  assert.equal(guardTrail({ ...ok, target: "Amount ₹ owner’s\u0000" }).targetLabel, "Amount ₹ owner’s");
  assert.throws(() => guardTrail({ ...ok, repairNote: "x".repeat(201) }), TrailError);
});

test("ms: NaN and Infinity become null; others are rounded and clamped", () => {
  assert.equal(guardTrail({ ...ok, ms: Number.NaN }).ms, null);
  assert.equal(guardTrail({ ...ok, ms: Number.POSITIVE_INFINITY }).ms, null);
  assert.equal(guardTrail({ ...ok, ms: Number.NEGATIVE_INFINITY }).ms, null);
  assert.equal(guardTrail({ ...ok, ms: -5 }).ms, 0);
  assert.equal(guardTrail({ ...ok, ms: 12.6 }).ms, 13);
});
