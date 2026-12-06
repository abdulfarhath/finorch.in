import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClientFrame } from "@orchesh/shared";
import { panelAct, panelEventId } from "./panel-act";

const f = (x: Record<string, unknown>) => ({ run_id: "r1", seq: 1, ...x }) as unknown as ClientFrame;

test("D-rev24 (1): a reconnect (seq from 1 again) and a new press is a new event; an outbox resend is the same", () => {
  const before = panelEventId("r1", "conn-a", f({ t: "control", action: "stop", press_id: "p-1111-aaaa" }));
  const resent = panelEventId("r1", "conn-b", f({ t: "control", action: "stop", press_id: "p-1111-aaaa", seq: 1 }));
  assert.equal(resent, before, "the resend after a reconnect keeps its press id: runs once");
  const newPress = panelEventId("r1", "conn-b", f({ t: "control", action: "stop", press_id: "p-2222-bbbb", seq: 1 }));
  assert.notEqual(newPress, before, "a new press with the same seq on the new socket is not a duplicate");
  // An older extension (no press id): the connection id keeps the reset seq apart.
  assert.notEqual(panelEventId("r1", "conn-a", f({ t: "continue" })), panelEventId("r1", "conn-b", f({ t: "continue" })));
});

test("D-rev24 (2): the continue after an approved click and an auto continue are not panel presses", () => {
  assert.equal(panelAct(f({ t: "continue", after_click: true })), null);
  assert.equal(panelAct(f({ t: "continue", auto: true })), null);
  assert.deepEqual(panelAct(f({ t: "continue" })), { t: "continue" });
  assert.equal(panelAct(f({ t: "control", action: "skip" })), null);
  assert.deepEqual(panelAct(f({ t: "approve", gate_id: "g1" })), { t: "approve", gate_id: "g1" });
});
