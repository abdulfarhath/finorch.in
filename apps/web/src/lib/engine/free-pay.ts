/**
 * D-free: may a PAYMENT gate be approved by code (free mode ON)? Only when the page asks for nothing the owner types:
 * no card number, expiry, CVV / CVC, PIN, OTP or password box. A saved-card page ("Pay now", "Confirm payment") passes;
 * a page with a card form never does (the gate stays the owner's). Pure: roles, labels and states only (R3).
 */
import type { GateScan, Snapshot, SnapEl } from "@orchesh/snapshot";

const HELD_FIELD = /\b(card|cvv|cvc|cvn|expiry|expiration|valid (thru|through)|pin|otp|one[- ]time|password|passcode|captcha|upi (id|address)|vpa)\b/i;
const FIELD_ROLES = new Set(["textbox", "combobox", "searchbox", "spinbutton"]);

/** True when the page holds no field the owner must type for the payment. */
export function payPageHoldsNoField(snap: Snapshot): boolean {
  return !snap.els.some((e) => e.secret || (FIELD_ROLES.has(e.role) && e.state !== "disabled" && HELD_FIELD.test(e.label ?? "")));
}

/** The one Pay / Confirm button of a page whose PAYMENT gate may be approved by code, else undefined. */
export function payControl(snap: Snapshot, scan: GateScan): SnapEl | undefined {
  if (!payPageHoldsNoField(snap)) return undefined;
  const ids = scan.gates.find((g) => g.kind === "PAYMENT")?.elementIds ?? [];
  const hits = ids.map((id) => snap.els[id]).filter((e): e is SnapEl => !!e && (e.role === "button" || e.role === "link") && scan.controls.get(e.id) === "PAYMENT" && e.state !== "disabled");
  return hits.length === 1 ? hits[0] : undefined;
}
