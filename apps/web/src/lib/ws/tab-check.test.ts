/** CORE2-5 A4: the gateway pins a run to the tab of its first snapshot and drops snapshots from any other tab. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { tabCheck } from "./tab-check";

test("A4: no pin yet, or the pinned tab: the snapshot goes to the loop", () => {
  assert.equal(tabCheck(null, 7), "ok");
  assert.equal(tabCheck(7, 7), "ok");
});

test("A4: a snapshot from another tab than the pin is wrong_tab (two WhatsApp tabs: only the pinned one counts)", () => {
  assert.equal(tabCheck(7, 8), "wrong_tab");
});
