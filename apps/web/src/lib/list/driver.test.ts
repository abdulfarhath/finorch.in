/** #6 loop over a list: the driver's pure parts (row status from run status, a row's values, the stored map's re-check). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { cellProblem, mapOk, rowStatusOf, rowValues } from "./driver";

const items = [{ name: "session.contact", label: "Contact" }, { name: "session.message", label: "Message" }];

test("rowStatusOf: waiting / repair = needs you, failed and stopped = failed, paused keeps the row", () => {
  assert.equal(rowStatusOf("queued"), "running");
  assert.equal(rowStatusOf("running"), "running");
  assert.equal(rowStatusOf("waiting_human"), "needs_you");
  assert.equal(rowStatusOf("ready_to_submit"), "needs_you");
  assert.equal(rowStatusOf("needs_repair"), "needs_you");
  assert.equal(rowStatusOf("done"), "done");
  assert.equal(rowStatusOf("failed"), "failed");
  assert.equal(rowStatusOf("stopped"), "failed");
  assert.equal(rowStatusOf("paused"), undefined);
});

test("rowValues: only mapped cells, trimmed; an empty cell gives nothing (the run asks)", () => {
  const map = [{ column: 2, name: "session.message" }, { column: 0, name: "session.contact" }];
  assert.deepEqual(rowValues(map, [" chinnu ", "ignored", "hi"]), { "session.contact": "chinnu", "session.message": "hi" });
  assert.deepEqual(rowValues(map, ["", "x", "  "]), {});
  assert.deepEqual(rowValues(map, ["only"]), { "session.contact": "only" });
});

test("mapOk: fails closed on any odd stored map", () => {
  assert.equal(mapOk([{ column: 0, name: "session.contact" }], 2, items), true);
  assert.equal(mapOk([], 2, items), false);
  assert.equal(mapOk("x", 2, items), false);
  assert.equal(mapOk([{ column: 2, name: "session.contact" }], 2, items), false, "column out of range");
  assert.equal(mapOk([{ column: -1, name: "session.contact" }], 2, items), false);
  assert.equal(mapOk([{ column: 0.5, name: "session.contact" }], 2, items), false);
  assert.equal(mapOk([{ column: 0, name: "session.pan" }], 2, items), false, "a name the skill does not type");
  assert.equal(mapOk([{ column: 0, name: "session.contact" }, { column: 1, name: "session.contact" }], 2, items), false, "a name twice");
  assert.equal(mapOk([{ column: 0, name: "session.contact" }, { column: 0, name: "session.message" }], 2, items), false, "a column twice");
});

test("cellProblem (review H1): an empty or invalid mapped cell stops the row before its run; the note names the column only", () => {
  const map = [{ column: 0, name: "session.contact" }, { column: 1, name: "session.message" }];
  assert.equal(cellProblem(map, ["chinnu", "hi"]), null);
  assert.equal(cellProblem(map, ["chinnu", "  "]), "Column 2 is empty in this row.");
  assert.equal(cellProblem(map, ["chinnu"]), "Column 2 is empty in this row.");
  const gst = [{ column: 0, name: "session.gstin" }];
  const bad = cellProblem(gst, ["NOT-A-GSTIN-SECRET"]);
  assert.equal(bad, "Column 1 does not look right in this row.");
  assert.ok(!bad!.includes("SECRET"), "never the cell");
});
