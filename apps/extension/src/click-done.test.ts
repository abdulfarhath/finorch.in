import assert from "node:assert/strict";
import { test } from "node:test";
import { clickDone } from "./click-done.ts";

test("D-rev24 (2): after an approved click, approved and continue(after_click) both go durably, in order", async () => {
  const sent: unknown[] = [];
  await clickDone("r1", { sendDurable: async (_r, f) => void sent.push(f), gateDone: async () => void sent.push("gate-done") });
  assert.deepEqual(sent, [{ t: "approved", ok: true }, "gate-done", { t: "continue", after_click: true }]);
});
