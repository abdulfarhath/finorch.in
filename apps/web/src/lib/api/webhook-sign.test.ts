import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { WEBHOOK_HEADERS as H } from "./contract";
import { newWebhookSecret, signWebhookHeaders, verifyWebhookHeaders } from "./webhook-sign";

const secret = "whsec_" + Buffer.from("0123456789abcdef0123456789abcdef").toString("base64");
const other = newWebhookSecret();
const body = '{"id":"1"}';
const now = 1_800_000_000_000;
const t = now / 1000;
const sign = (s = secret, o: Partial<{ id: string; timestamp: number; body: string }> = {}) => signWebhookHeaders(s, { id: "evt_1", timestamp: t, body, ...o });
const v = (h: Record<string, string>, over: Record<string, unknown> = {}) =>
  verifyWebhookHeaders({ payload: body, headers: { id: h[H.id], timestamp: h[H.timestamp], signature: h[H.signature] }, secret, nowMs: now, ...over });

test("webhook-signature-verifies", () => {
  assert.equal(v(sign()), true);
  assert.equal(v(sign(secret, { body: body + " " })), false); // tampered body
  assert.equal(v(sign(other)), false); // wrong secret
  assert.equal(v({ ...sign(), [H.id]: "evt_2" }), false); // changed id
  assert.equal(v(sign(secret, { timestamp: t - 301 })), false);
  assert.equal(v(sign(secret, { timestamp: t + 301 })), false);
  assert.equal(v(sign(secret, { timestamp: t - 299 })), true);
  const good = sign();
  const two = { ...good, [H.signature]: `v1,${Buffer.alloc(32).toString("base64")} ${good[H.signature]}` };
  assert.equal(v(two), true); // second entry right
  assert.equal(v({ ...good, [H.signature]: `v2,${good[H.signature].slice(3)}` }), false); // unknown version
  const bad: Record<string, string>[] = [
    { ...good, [H.signature]: "" }, { ...good, [H.signature]: "garbage" }, { ...good, [H.signature]: "v1,short" },
    { ...good, [H.timestamp]: "abc" }, { ...good, [H.timestamp]: "" }, { ...good, [H.id]: "" },
  ];
  for (const b of bad) assert.equal(v(b), false, JSON.stringify(b));
  assert.equal(v(good, { secret: "whsec_not base64!" }), false);
  assert.equal(v(good, { secret: "plain" }), false);
});

test("scheme: id.timestamp.body, base64 key bytes, base64 output", () => {
  const h = sign();
  const key = Buffer.from("0123456789abcdef0123456789abcdef");
  const want = createHmac("sha256", key).update(`evt_1.${t}.${body}`).digest("base64");
  assert.equal(h[H.signature], `v1,${want}`);
  assert.equal(h[H.id], "evt_1");
  assert.equal(h[H.timestamp], String(t));
  assert.throws(() => signWebhookHeaders("whsec_%%%", { id: "a", timestamp: 1, body: "" }));
});

test("newWebhookSecret", () => {
  const s = newWebhookSecret();
  assert.match(s, /^whsec_[A-Za-z0-9+/]{43}=$/);
  assert.equal(Buffer.from(s.slice(6), "base64").length, 32);
  assert.notEqual(s, newWebhookSecret());
});

// Review r2 LOW-10: the Standard Webhooks spec's own test vector (values only), so other libraries verify our sends.
test("standard-webhooks-vector", () => {
  const h = signWebhookHeaders("whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw", { id: "msg_p5jXN8AQM9LWM0D4loKWxJek", timestamp: 1614265330, body: '{"test": 2432232314}' });
  assert.equal(h["webhook-signature"], "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=");
});
