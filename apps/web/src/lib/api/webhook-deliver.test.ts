import { test } from "node:test";
import assert from "node:assert/strict";
import { WEBHOOK_HEADERS } from "./contract";
import { WEBHOOK_MAX_ATTEMPTS, backoffMs, deliverOnce, nextState } from "./webhook-deliver";
import { newWebhookSecret, verifyWebhookHeaders } from "./webhook-sign";

test("backoff follows the Standard Webhooks schedule, jitter bounds", () => {
  const exp = [5_000, 300_000, 1_800_000, 7_200_000, 18_000_000, 36_000_000, 36_000_000];
  exp.forEach((e, i) => assert.equal(backoffMs(i + 1, () => 0.5), e, `after failure ${i + 1}`));
  assert.equal(backoffMs(30, () => 0.5), 36_000_000);
  assert.equal(backoffMs(1, () => 0), 4_000);
  assert.equal(backoffMs(1, () => 1), 6_000);
  assert.equal(WEBHOOK_MAX_ATTEMPTS, 8);
  assert.equal(exp.reduce((x, y) => x + y, 0), (27 * 3600 + 35 * 60 + 5) * 1000); // about 27.6 h
  for (let i = 0; i < 100; i++) {
    const b = backoffMs(4);
    assert.ok(b >= 5_760_000 && b <= 8_640_000);
  }
});

test("deliverOnce sends signed headers", async () => {
  let got: { url: string; headers: Record<string, string>; body: string } | undefined;
  const nowMs = 1_800_000_000_000;
  const secret = newWebhookSecret();
  const r = await deliverOnce({
    url: "https://h.example.com/x", secret, eventId: "evt-1", body: '{"a":1}', nowMs,
    post: async (url, o) => ((got = { url, ...o }), { status: 200 }),
  });
  assert.deepEqual(r, { ok: true, status: 200 });
  assert.equal(got!.headers["content-type"], "application/json");
  assert.equal(got!.headers["user-agent"], "FINORCH-Webhooks/1");
  assert.equal(got!.headers[WEBHOOK_HEADERS.id], "evt-1");
  const h = got!.headers;
  assert.equal(verifyWebhookHeaders({ payload: got!.body, headers: { id: h[WEBHOOK_HEADERS.id], timestamp: h[WEBHOOK_HEADERS.timestamp], signature: h[WEBHOOK_HEADERS.signature] }, secret, nowMs }), true);
  const non2xx = await deliverOnce({ url: "u", secret, eventId: "e", body: "{}", nowMs, post: async () => ({ status: 500 }) });
  assert.deepEqual(non2xx, { ok: false, status: 500 });
  const err = await deliverOnce({ url: "u", secret, eventId: "e", body: "{}", nowMs, post: async () => ({ error: "timeout" }) });
  assert.deepEqual(err, { ok: false, error: "timeout" });
});

test("nextState", () => {
  const now = 1_000_000;
  assert.deepEqual(nextState({ attempts: 2 }, { ok: true, status: 200 }, now), { status: "delivered", attempts: 3, nextAttemptAt: null, lastError: null });
  const p = nextState({ attempts: 0 }, { ok: false, status: 500 }, now, () => 0.5);
  assert.equal(p.status, "pending");
  assert.equal(p.nextAttemptAt!.getTime(), now + 5_000);
  assert.equal(p.lastError, "http 500");
  assert.equal(nextState({ attempts: WEBHOOK_MAX_ATTEMPTS - 2 }, { ok: false, status: 500 }, now).status, "pending");
  const dead = nextState({ attempts: WEBHOOK_MAX_ATTEMPTS - 1 }, { ok: false, status: 500 }, now);
  assert.equal(dead.status, "dead");
  assert.equal(dead.nextAttemptAt, null);
  assert.equal(nextState({ attempts: 0 }, { ok: false, status: 410 }, now).status, "dead");
});

test("lastError never includes the secret or body", async () => {
  const secret = "whsec_" + Buffer.from("SUPERSECRET-SUPERSECRET-SUPERSEC").toString("base64");
  const body = '{"secretbody":true}';
  const r = await deliverOnce({ url: "u", secret, eventId: "e", body, nowMs: 1, post: async () => ({ error: "x".repeat(500) }) });
  const s = nextState({ attempts: 0 }, r, 1);
  assert.ok(s.lastError!.length <= 200);
  assert.ok(!s.lastError!.includes("SUPERSECRET") && !s.lastError!.includes("whsec_") && !s.lastError!.includes("secretbody"));
});

test("a malformed secret does not throw and is not echoed", async () => {
  const r = await deliverOnce({ url: "u", secret: "whsec_%%%LEAK", eventId: "e", body: "{}", nowMs: 1, post: async () => ({ status: 200 }) });
  assert.deepEqual(r, { ok: false, error: "bad webhook secret" });
});
