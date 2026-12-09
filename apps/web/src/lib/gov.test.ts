// D-free (8 Dec): free mode never changes R12; anyGovHost names the hosts where a Send / Submit / File is never auto-approved.
import assert from "node:assert/strict";
import test from "node:test";
import { anyGovHost, declineOf, freeHostsOk, govOrUnknownHosts, isOwnerFinalGate, isPayHost, modeForHosts, ownerFinalLearned, recipeOwesSubmit } from "./gov";

test("anyGovHost: gov.in / nic.in and their subdomains, with or without a port; never a look-alike", () => {
  assert.equal(anyGovHost(["reg.gov.in"]), true);
  assert.equal(anyGovHost(["x.nic.in:8443"]), true);
  assert.equal(anyGovHost(["web.whatsapp.com", "reg.gov.in"]), true);
  assert.equal(anyGovHost(["gov.in.evil.com", "localhost:3000", "web.whatsapp.com"]), false);
  assert.equal(anyGovHost([]), false);
});

test("modeForHosts: a government host is prepare unless ORCHESH_GOV_AUTOMATION=fill (free mode has no say)", () => {
  const old = process.env.ORCHESH_GOV_AUTOMATION;
  try {
    delete process.env.ORCHESH_GOV_AUTOMATION;
    assert.equal(modeForHosts(["reg.gov.in"], "training"), "prepare");
    process.env.ORCHESH_GOV_AUTOMATION = "fill";
    assert.equal(modeForHosts(["reg.gov.in"], "training"), "training");
  } finally { if (old === undefined) delete process.env.ORCHESH_GOV_AUTOMATION; else process.env.ORCHESH_GOV_AUTOMATION = old; }
});

test("freeHostsOk: free mode may approve only with the live page host known, clean, non-gov, non-payment; no host = it asks", () => {
  assert.equal(freeHostsOk("web.whatsapp.com", ["localhost:3100"]), true);
  assert.equal(freeHostsOk(undefined, ["web.whatsapp.com"]), false, "no page host, even with known domains");
  assert.equal(freeHostsOk(null), false);
  assert.equal(freeHostsOk("", ["web.whatsapp.com"]), false);
  assert.equal(freeHostsOk("web.whatsapp.com", ["reg.gov.in"]), false, "a gov domain in the run");
  assert.equal(freeHostsOk("reg.gov.in"), false, "the page is a gov host");
  assert.equal(freeHostsOk("checkout.shop.test"), false, "a payment host");
  assert.equal(freeHostsOk("bad host!"), false, "not a clean hostname");
  assert.equal(isPayHost("pay.test"), true);
  assert.equal(isPayHost("shop.test"), false);
});

test("D-integ-review1 (L5): the owner's Submit is SUBMIT, or a DSC / EVC with no later Submit / Pay / sign gate; never PAYMENT alone", () => {
  assert.equal(isOwnerFinalGate("SUBMIT", []), true);
  assert.equal(isOwnerFinalGate("SUBMIT", ["SUBMIT"]), true);
  assert.equal(isOwnerFinalGate("PAYMENT", []), false, "paying a challan files nothing");
  assert.equal(isOwnerFinalGate("EVC", []), true, "File with EVC as the last gate is the filing");
  assert.equal(isOwnerFinalGate("DSC", [undefined, "OTP"]), true, "an OTP after the sign is part of it");
  assert.equal(isOwnerFinalGate("DSC", [undefined, "SUBMIT"]), false, "a sign before the Submit is not the filing");
  assert.equal(isOwnerFinalGate("EVC", null), true, "no recipe step: fail closed");
  assert.equal(isOwnerFinalGate("OTP", null), false);
  assert.equal(isOwnerFinalGate("LOGIN", []), false);
  assert.equal(isOwnerFinalGate(undefined, []), false);
});

test("D-integ-review1 (H1): only a recipe with an owner-final gate step owes the Submit (its own gate or gates.json's)", () => {
  const step = (id: string, gate?: string) => (gate ? { id, gate } : { id, gate: null }) as never;
  assert.equal(recipeOwesSubmit({ steps: [step("s1"), step("s2")] }, []), false, "read-only: no gate");
  assert.equal(recipeOwesSubmit({ steps: [step("s1", "LOGIN"), step("s2")] }, []), false, "a login gate owes nothing");
  assert.equal(recipeOwesSubmit({ steps: [step("s1"), step("s2", "SUBMIT")] }, []), true);
  assert.equal(recipeOwesSubmit({ steps: [step("s1"), step("s2")] }, [{ kind: "SUBMIT", where: { step_id: "s2" } }] as never), true, "gates.json names it");
  assert.equal(recipeOwesSubmit({ steps: [step("s1", "PAYMENT")] }, []), false);
  assert.equal(recipeOwesSubmit({ steps: [step("s1", "EVC")] }, []), true);
});

test("D-integ-review1 (L4): govOrUnknownHosts: any gov host, an unclean host, or none at all", () => {
  assert.equal(govOrUnknownHosts(["whatsapp.test"]), false);
  assert.equal(govOrUnknownHosts(["whatsapp.test", "reg.gov.in:443"]), true);
  assert.equal(govOrUnknownHosts([null, undefined, ""]), true, "no host known: fail closed");
  assert.equal(govOrUnknownHosts(["bad host!"]), true);
});

test("D-integ-review3 (LOW-2): a learning run's gates: a declined Submit does not count; DSC / EVC only as the last filing gate", () => {
  const t = (m: number) => new Date(Date.UTC(2026, 11, 9, 9, m));
  const g = (kind: string, open: number, close: number | null) => ({ kind, openedAt: t(open), closedAt: close === null ? null : t(close) });
  assert.equal(ownerFinalLearned([g("LOGIN", 0, 1), g("SUBMIT", 2, 3)], []), true, "the owner did the Submit while learning");
  assert.equal(ownerFinalLearned([g("LOGIN", 0, 1), g("SUBMIT", 2, 3)], [t(3)]), false, "declined ('No, do this instead') while it was open");
  assert.equal(ownerFinalLearned([g("SUBMIT", 2, 3), g("SUBMIT", 5, 6)], [t(3)]), true, "a later Submit the owner did counts");
  assert.equal(ownerFinalLearned([g("LOGIN", 0, 1), g("OTP", 2, 3)], []), false, "no filing gate");
  assert.equal(ownerFinalLearned([g("EVC", 2, 3)], []), true, "EVC as the last filing gate is the filing");
  assert.equal(ownerFinalLearned([g("DSC", 2, 3), g("PAYMENT", 4, 5)], []), false, "a sign before a payment is not the filing; a payment alone never is");
  assert.equal(ownerFinalLearned([g("DSC", 2, 3), g("SUBMIT", 4, 5)], [t(5)]), true, "the declined Submit drops out: the DSC is then the last filing gate");
});

test("followups-lows (integ LOW 4): a decline that names its gate drops only that gate, whatever the clocks say", () => {
  const t = (m: number) => new Date(Date.UTC(2026, 11, 9, 9, m));
  const g = (id: string, kind: string, open: number, close: number | null) => ({ id, kind, openedAt: t(open), closedAt: close === null ? null : t(close) });
  // gate B opens a second after gate A closed; the decline of A is stamped 1 s late, inside B's window
  const a = g("A", "SUBMIT", 2, 3);
  const b = g("B", "SUBMIT", 3, 4);
  const lateDeclineOfA = { at: new Date(t(3).getTime() + 500), gateId: "A" };
  assert.equal(ownerFinalLearned([a], [lateDeclineOfA]), false, "A was declined");
  assert.equal(ownerFinalLearned([a, b], [lateDeclineOfA]), true, "B was not declined: the owner pressed it");
  assert.equal(ownerFinalLearned([a, b], [{ at: t(3), gateId: "B" }, lateDeclineOfA]), false, "both declined");
  // an old audit row with no gate id keeps the time-window rule
  assert.equal(ownerFinalLearned([a], [t(3)]), false);
});

test("followups-lows: declineOf reads the gate id from the audit target the chat action writes", () => {
  const at = new Date(0);
  assert.equal(declineOf(at, "run-1 · gate-9").gateId, "gate-9");
  assert.equal(declineOf(at, "run-1").gateId, null, "an older row: time window");
  assert.equal(declineOf(at, null).gateId, null);
});
