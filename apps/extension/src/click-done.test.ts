import assert from "node:assert/strict";
import { test } from "node:test";
import { clickDone } from "./click-done.ts";

test("D-rev24 (2): after an approved click, approved and continue(after_click) both go durably, in order", async () => {
  const sent: unknown[] = [];
  await clickDone("r1", { sendDurable: async (_r, f) => void sent.push(f), gateDone: async () => void sent.push("gate-done") });
  assert.deepEqual(sent, [{ t: "approved", ok: true }, "gate-done", { t: "continue", after_click: true }]);
});

test("D-dialog1: the site box the approved press opened goes with `approved` (kind, who, length; never the text)", async () => {
  const sent: unknown[] = [];
  const dialogs = [{ kind: "confirm" as const, by: "finorca" as const, len: 20 }];
  await clickDone("r1", { dialogs, sendDurable: async (_r, f) => void sent.push(f), gateDone: async () => void sent.push("gate-done") });
  assert.deepEqual(sent, [{ t: "approved", ok: true, dialogs }, "gate-done", { t: "continue", after_click: true }]);
});
