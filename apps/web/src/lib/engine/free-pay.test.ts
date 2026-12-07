// D-free: a PAYMENT gate is approved by code only on a page that asks for nothing the owner types.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Snapshot } from "@orchesh/snapshot";
import { payPageHoldsNoField } from "./free-pay";

const snap = (els: { role: string; label?: string; secret?: boolean; state?: string }[]) => ({ els: els.map((e, id) => ({ id, ...e })) }) as unknown as Snapshot;

test("a saved-card page (Pay now, no field) passes", () => {
  assert.equal(payPageHoldsNoField(snap([{ role: "button", label: "Pay now" }, { role: "heading", label: "Fee payment" }])), true);
});

test("a card number, expiry, CVV, PIN, OTP or password box never passes", () => {
  for (const label of ["Card number", "Expiry date", "CVV", "ATM PIN", "Enter OTP", "Password", "UPI ID"]) {
    assert.equal(payPageHoldsNoField(snap([{ role: "textbox", label }, { role: "button", label: "Pay now" }])), false, label);
  }
  assert.equal(payPageHoldsNoField(snap([{ role: "textbox", secret: true }, { role: "button", label: "Pay" }])), false, "a secret box");
});

test("a PAYMENT step keeps its Pay control only when free mode approved it; OFF saves none (as before)", async () => {
  const { approveStep, approveTargetOf, gateStep } = await import("./step-saver");
  const base = gateStep("s06", "PAYMENT", "0123456789abcdef");
  const g = { kind: "PAYMENT", target: { role: "button", label: "Pay now" } };
  assert.equal(approveStep(base, g).target, undefined);
  assert.equal(approveTargetOf(approveStep(base, g)), undefined);
  const on = approveStep(base, g, true);
  assert.deepEqual(approveTargetOf(on, true), { role: "button", label: "Pay now" });
  assert.equal(approveTargetOf(on), undefined, "replay with free mode OFF never reads it");
});
