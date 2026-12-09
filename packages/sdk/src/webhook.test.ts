/** @finorch/sdk: webhook verify tests (Standard Webhooks scheme). */
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyWebhook, signWebhook, WebhookVerificationError } from "./index.ts";

const keyBytes = Buffer.from("0123456789abcdef0123456789abcdef");
const secret = "whsec_" + keyBytes.toString("base64");
const body = JSON.stringify({ id: "e1", type: "run.needs_owner", created_at: "t", data: { run: { id: "r1", status: "needs_owner", needs_owner: { kind: "PAYMENT", opened_at: "t" } } } });
const T = 1_800_000_000;
const now = () => T * 1000;
const bad = (e: unknown) => e instanceof WebhookVerificationError;
const sign = (o: Partial<{ timestamp: number; secret: string; id: string }> = {}) => signWebhook({ payload: body, secret, timestamp: T, id: "e1", ...o });

test("valid signature returns the event (record and Headers)", () => {
  const h = sign();
  assert.match(h["webhook-signature"], /^v1,[A-Za-z0-9+/]{43}=$/);
  assert.equal(verifyWebhook({ payload: body, headers: h, secret, now }).type, "run.needs_owner");
  assert.equal(verifyWebhook({ payload: body, headers: new Headers(h), secret, now }).id, "e1");
  const upper = { "Webhook-Id": h["webhook-id"], "WEBHOOK-TIMESTAMP": h["webhook-timestamp"], "Webhook-Signature": h["webhook-signature"] };
  assert.equal(verifyWebhook({ payload: body, headers: upper, secret, now }).id, "e1");
});

test("matches the documented scheme and accepts bytes", () => {
  const sig = createHmac("sha256", keyBytes).update(`e1.${T}.${body}`).digest("base64");
  const headers = { "webhook-id": "e1", "webhook-timestamp": String(T), "webhook-signature": `v1,${sig}` };
  assert.equal(verifyWebhook({ payload: new TextEncoder().encode(body), headers, secret, now }).id, "e1");
});

test("tampered body, wrong secret, changed id fail", () => {
  const h = sign();
  assert.throws(() => verifyWebhook({ payload: body + " ", headers: h, secret, now }), bad);
  assert.throws(() => verifyWebhook({ payload: body, headers: sign({ secret: "whsec_" + Buffer.alloc(32, 1).toString("base64") }), secret, now }), bad);
  assert.throws(() => verifyWebhook({ payload: body, headers: { ...h, "webhook-id": "e2" }, secret, now }), bad);
});

test("old and future timestamps fail, edge passes", () => {
  assert.throws(() => verifyWebhook({ payload: body, headers: sign({ timestamp: T - 301 }), secret, now }), bad);
  assert.throws(() => verifyWebhook({ payload: body, headers: sign({ timestamp: T + 301 }), secret, now }), bad);
  assert.equal(verifyWebhook({ payload: body, headers: sign({ timestamp: T - 300 }), secret, now }).id, "e1");
  assert.throws(() => verifyWebhook({ payload: body, headers: sign({ timestamp: T - 301 }), secret, now, toleranceSeconds: 10 }), bad);
});

test("several signatures: any match passes", () => {
  const h = sign();
  const wrong = `v1,${Buffer.alloc(32).toString("base64")}`;
  assert.equal(verifyWebhook({ payload: body, headers: { ...h, "webhook-signature": `${wrong} ${h["webhook-signature"]}` }, secret, now }).id, "e1");
  assert.throws(() => verifyWebhook({ payload: body, headers: { ...h, "webhook-signature": `${wrong} v1,abcd` }, secret, now }), bad);
  assert.throws(() => verifyWebhook({ payload: body, headers: { ...h, "webhook-signature": h["webhook-signature"].replace("v1,", "v2,") }, secret, now }), bad);
});

test("missing or malformed headers and secret fail", () => {
  const h = sign();
  for (const x of [{}, { ...h, "webhook-signature": "" }, { ...h, "webhook-signature": "garbage" }, { ...h, "webhook-timestamp": "abc" }, { ...h, "webhook-id": "" }]) {
    assert.throws(() => verifyWebhook({ payload: body, headers: x, secret, now }), bad, JSON.stringify(x));
  }
  assert.throws(() => verifyWebhook({ payload: body, headers: h, secret: "whsec_not base64!", now }), bad);
  assert.throws(() => verifyWebhook({ payload: body, headers: h, secret: "plain", now }), bad);
});

// Review r2 LOW-10 / LOW-9: the spec's test vector, as text and as raw bytes.
test("standard-webhooks-vector verifies (string and bytes)", () => {
  const headers = { "webhook-id": "msg_p5jXN8AQM9LWM0D4loKWxJek", "webhook-timestamp": "1614265330", "webhook-signature": "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=" };
  const secret = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
  const now = () => 1614265330_000;
  const body = '{"test": 2432232314}';
  assert.deepEqual(verifyWebhook({ payload: body, headers, secret, now }), { test: 2432232314 });
  assert.deepEqual(verifyWebhook({ payload: new TextEncoder().encode(body), headers, secret, now }), { test: 2432232314 });
});
