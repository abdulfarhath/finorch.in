/** @finorch/sdk: webhook verify tests. */
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyWebhook, signWebhook, WebhookVerificationError } from "./index.ts";

const secret = "whsec_testsecret";
const body = JSON.stringify({ id: "e1", type: "run.needs_owner", created_at: "t", data: { run: { id: "r1", status: "needs_owner", needs_owner: { kind: "PAYMENT", opened_at: "t" } } } });
const T = 1_800_000_000;
const now = () => T * 1000;
const bad = (e: unknown) => e instanceof WebhookVerificationError;

test("valid signature returns the event", () => {
  const header = signWebhook({ payload: body, secret, timestamp: T });
  assert.match(header, /^t=1800000000,v1=[0-9a-f]{64}$/);
  const ev = verifyWebhook({ payload: body, header, secret, now });
  assert.equal(ev.type, "run.needs_owner");
});

test("matches the documented scheme and accepts bytes", () => {
  const hex = createHmac("sha256", secret).update(`${T}.${body}`).digest("hex");
  const ev = verifyWebhook({ payload: new TextEncoder().encode(body), header: `t=${T},v1=${hex}`, secret, now });
  assert.equal(ev.id, "e1");
});

test("tampered body fails", () => {
  const header = signWebhook({ payload: body, secret, timestamp: T });
  assert.throws(() => verifyWebhook({ payload: body + " ", header, secret, now }), bad);
});

test("wrong secret fails", () => {
  const header = signWebhook({ payload: body, secret: "whsec_other", timestamp: T });
  assert.throws(() => verifyWebhook({ payload: body, header, secret, now }), bad);
});

test("old and future timestamps fail, edge passes", () => {
  const old = signWebhook({ payload: body, secret, timestamp: T - 301 });
  assert.throws(() => verifyWebhook({ payload: body, header: old, secret, now }), bad);
  const fut = signWebhook({ payload: body, secret, timestamp: T + 301 });
  assert.throws(() => verifyWebhook({ payload: body, header: fut, secret, now }), bad);
  const edge = signWebhook({ payload: body, secret, timestamp: T - 300 });
  assert.equal(verifyWebhook({ payload: body, header: edge, secret, now }).id, "e1");
  assert.throws(() => verifyWebhook({ payload: body, header: old, secret, now, toleranceSeconds: 10 }), bad);
});

test("several v1 entries: any match passes", () => {
  const good = signWebhook({ payload: body, secret, timestamp: T }).split(",")[1]!;
  const header = `t=${T},v1=${"0".repeat(64)},${good}`;
  assert.equal(verifyWebhook({ payload: body, header, secret, now }).id, "e1");
  assert.throws(() => verifyWebhook({ payload: body, header: `t=${T},v1=${"0".repeat(64)},v1=abcd`, secret, now }), bad);
});

test("missing or malformed header fails", () => {
  for (const h of [null, "", "garbage", `v1=${"a".repeat(64)}`, `t=${T}`, `t=abc,v1=aa`, `t=${T},v1=zz`]) {
    assert.throws(() => verifyWebhook({ payload: body, header: h, secret, now }), bad, String(h));
  }
});
