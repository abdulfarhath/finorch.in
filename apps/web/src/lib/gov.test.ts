// D-free (8 Dec): free mode never changes R12; anyGovHost names the hosts where a Send / Submit / File is never auto-approved.
import assert from "node:assert/strict";
import test from "node:test";
import { anyGovHost, freeHostsOk, isPayHost, modeForHosts } from "./gov";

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
