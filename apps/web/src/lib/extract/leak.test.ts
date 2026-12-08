import assert from "node:assert/strict";
import { test } from "node:test";
import { assertNoValues } from "./leak";

test("assertNoValues returns the values found, case-sensitive, ignores short ones", () => {
  assert.deepEqual(assertNoValues(["Invoice INV-1001 total"], ["INV-1001", "inv-1001", "to", "9999"]), ["INV-1001"]);
  assert.deepEqual(assertNoValues(["abc", "def"], ["xyz"]), []);
  assert.deepEqual(assertNoValues(["a", "b INV-7"], ["INV-7", "INV-7"]), ["INV-7"]);
});
