// D-free (8 Dec): free mode never changes R12; anyGovHost names the hosts where a Send / Submit / File is never auto-approved.
import assert from "node:assert/strict";
import test from "node:test";
import { anyGovHost, freeHostsOk, govOrUnknownHosts, isOwnerFinalGate, isPayHost, modeForHosts, recipeOwesSubmit } from "./gov";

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
