import { test } from "node:test";
import assert from "node:assert/strict";
import { PICK_MAX, pickLabel, pickableFiles, slotOfKey } from "./file-pick";

test("slotOfKey accepts file slots only", () => {
  assert.equal(slotOfKey("file.gstr2b"), "file.gstr2b");
  assert.equal(slotOfKey("session.pan"), null);
  assert.equal(slotOfKey("file.Bad Name"), null);
});

test("pickableFiles: newest first, at most 20, bad rows dropped", () => {
  const rows = Array.from({ length: 25 }, (_, i) => ({ id: `id${i}`, name: `f${i}.pdf`, type: "pdf", size: 1, at: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString() }));
  const out = pickableFiles([...rows, null, { id: 1 }, { name: "x" }]);
  assert.equal(out.length, PICK_MAX);
  assert.equal(out[0]!.id, "id24");
  assert.deepEqual(pickableFiles("nope"), []);
});

test("pickLabel: name, type, date", () => {
  assert.equal(pickLabel({ id: "a", name: "gstr2b.json", type: "json", size: 1, at: "2026-12-08T10:00:00Z" }), "gstr2b.json, json, 8 Dec");
});

test("pickableFiles: files of the asked slot come first, even when older; the rest follow newest first", () => {
  const rows = [
    { id: "new", name: "a.pdf", type: "pdf", size: 1, at: "2026-12-08T10:00:00Z", slot: "file.other" },
    { id: "old", name: "b.pdf", type: "pdf", size: 1, at: "2026-12-01T10:00:00Z", slot: "file.gstr2b" },
    { id: "mid", name: "c.pdf", type: "pdf", size: 1, at: "2026-12-05T10:00:00Z" },
  ];
  assert.deepEqual(pickableFiles(rows, "file.gstr2b").map((f) => f.id), ["old", "new", "mid"]);
  assert.deepEqual(pickableFiles(rows).map((f) => f.id), ["new", "mid", "old"]);
});
