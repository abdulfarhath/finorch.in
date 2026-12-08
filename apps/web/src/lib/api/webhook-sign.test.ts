import { test } from "node:test";
import assert from "node:assert/strict";
import { newWebhookSecret, signatureHeader, verifySignature } from "./webhook-sign";

const secret = "whsec_test";
const body = '{"id":"1"}';
const now = 1_800_000_000_000;
const t = now / 1000;
const v = (header: string, over: Record<string, unknown> = {}) => verifySignature({ payload: body, header, secret, nowMs: now, ...over });

test("webhook-signature-verifies", () => {
  assert.equal(v(signatureHeader(secret, body, t)), true);
  assert.equal(v(signatureHeader(secret, body + " ", t)), false); // tampered
  assert.equal(verifySignature({ payload: body, header: signatureHeader("whsec_other", body, t), secret, nowMs: now }), false);
  assert.equal(v(signatureHeader(secret, body, t - 301)), false);
  assert.equal(v(signatureHeader(secret, body, t + 301)), false);
  assert.equal(v(signatureHeader(secret, body, t - 299)), true);
  const good = signatureHeader(secret, body, t);
  assert.equal(v(good.replace(/v1=/, "v1=" + "0".repeat(64) + ",v1=")), true); // second entry right
  for (const bad of ["", "garbage", "t=abc,v1=00", `t=${t}`, `v1=${"a".repeat(64)}`, `t=${t},v1=short`]) assert.equal(v(bad), false, bad);
});

test("newWebhookSecret", () => {
  const s = newWebhookSecret();
  assert.match(s, /^whsec_[A-Za-z0-9_-]{43}$/);
  assert.notEqual(s, newWebhookSecret());
});
