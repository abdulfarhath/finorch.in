import assert from "node:assert/strict";
import { test } from "node:test";
import { chipText, percentOf, uploadsReducer, type Upload } from "./upload-progress";

const add = (id: string, total: number) => ({ type: "add", id, name: `${id}.pdf`, total }) as const;

test("add queues a file at 0 bytes; a second add of the same id does not duplicate it", () => {
  let s: Upload[] = [];
  s = uploadsReducer(s, add("a", 100));
  s = uploadsReducer(s, add("a", 100));
  assert.deepEqual(s, [{ id: "a", name: "a.pdf", loaded: 0, total: 100, status: "sending" }]);
});

test("progress moves the bytes, is clamped to the total and never goes back", () => {
  let s = uploadsReducer([], add("a", 100));
  s = uploadsReducer(s, { type: "progress", id: "a", loaded: 40 });
  assert.equal(s[0]!.loaded, 40);
  s = uploadsReducer(s, { type: "progress", id: "a", loaded: 10 });
  assert.equal(s[0]!.loaded, 40);
  s = uploadsReducer(s, { type: "progress", id: "a", loaded: 500 });
  assert.equal(s[0]!.loaded, 100);
  assert.equal(percentOf(s[0]!), 100);
});

test("done fills the bar; failed keeps the reason; later progress does not change an ended file", () => {
  let s = uploadsReducer(uploadsReducer([], add("a", 100)), add("b", 50));
  s = uploadsReducer(s, { type: "done", id: "a" });
  s = uploadsReducer(s, { type: "failed", id: "b", error: "Too big." });
  s = uploadsReducer(s, { type: "progress", id: "a", loaded: 3 });
  s = uploadsReducer(s, { type: "progress", id: "b", loaded: 30 });
  assert.deepEqual(s.map((u) => [u.status, u.loaded, u.error]), [["done", 100, undefined], ["failed", 0, "Too big."]]);
  assert.equal(chipText(s[0]!), "a.pdf: sent");
  assert.equal(chipText(s[1]!), "b.pdf: not sent. Too big.");
});

test("unknown id is ignored; clear drops ended files and keeps the ones still sending", () => {
  let s = uploadsReducer(uploadsReducer([], add("a", 0)), add("b", 10));
  const same = uploadsReducer(s, { type: "progress", id: "zz", loaded: 5 });
  assert.equal(same, s);
  s = uploadsReducer(s, { type: "done", id: "a" });
  s = uploadsReducer(s, { type: "clear" });
  assert.deepEqual(s.map((u) => u.id), ["b"]);
  assert.equal(percentOf({ ...s[0]!, total: 0 }), 0);
  assert.equal(chipText(s[0]!), "b.pdf: 0%");
});
