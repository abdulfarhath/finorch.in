import { test } from "node:test";
import assert from "node:assert/strict";
import { WEBHOOK_HEADERS } from "./contract";
import { WEBHOOK_MAX_ATTEMPTS, backoffMs, deliverOnce, nextState } from "./webhook-deliver";
import { verifySignature } from "./webhook-sign";

test("backoff growth, cap, jitter bounds", () => {
  assert.equal(backoffMs(1, () => 0.5), 30_000);
  assert.equal(backoffMs(2, () => 0.5), 60_000);
  assert.equal(backoffMs(3, () => 0.5), 120_000);
  assert.equal(backoffMs(30, () => 0.5), 6 * 3600_000);
  assert.equal(backoffMs(1, () => 0), 24_000);
  assert.equal(backoffMs(1, () => 1), 36_000);
  for (let i = 0; i < 100; i++) {
    const b = backoffMs(4);
    assert.ok(b >= 192_000 && b <= 288_000);
  }
});

test("deliverOnce sends signed headers", async () => {
  let got: { url: string; headers: Record<string, string>; body: string } | undefined;
  const nowMs = 1_800_000_000_000;
  const r = await deliverOnce({
    url: "https://h.example.com/x", secret: "whsec_s", eventId: "evt-1", body: '{"a":1}', nowMs,
    post: async (url, o) => ((got = { url, ...o }), { status: 200 }),
  });
  assert.deepEqual(r, { ok: true, status: 200 });
  assert.equal(got!.headers["content-type"], "application/json");
  assert.equal(got!.headers["user-agent"], "FINORCH-Webhooks/1");
  assert.equal(got!.headers[WEBHOOK_HEADERS.id], "evt-1");
  assert.equal(verifySignature({ payload: got!.body, header: got!.headers[WEBHOOK_HEADERS.signature]!, secret: "whsec_s", nowMs }), true);
  const non2xx = await deliverOnce({ url: "u", secret: "s", eventId: "e", body: "{}", nowMs, post: async () => ({ status: 500 }) });
  assert.deepEqual(non2xx, { ok: false, status: 500 });
  const err = await deliverOnce({ url: "u", secret: "s", eventId: "e", body: "{}", nowMs, post: async () => ({ error: "timeout" }) });
  assert.deepEqual(err, { ok: false, error: "timeout" });
});

test("nextState", () => {
  const now = 1_000_000;
  assert.deepEqual(nextState({ attempts: 2 }, { ok: true, status: 200 }, now), { status: "delivered", attempts: 3, nextAttemptAt: null, lastError: null });
  const p = nextState({ attempts: 0 }, { ok: false, status: 500 }, now, () => 0.5);
  assert.equal(p.status, "pending");
  assert.equal(p.nextAttemptAt!.getTime(), now + 30_000);
  assert.equal(p.lastError, "http 500");
  assert.equal(nextState({ attempts: WEBHOOK_MAX_ATTEMPTS - 2 }, { ok: false, status: 500 }, now).status, "pending");
  const dead = nextState({ attempts: WEBHOOK_MAX_ATTEMPTS - 1 }, { ok: false, status: 500 }, now);
  assert.equal(dead.status, "dead");
  assert.equal(dead.nextAttemptAt, null);
  assert.equal(nextState({ attempts: 0 }, { ok: false, status: 410 }, now).status, "dead");
});

test("lastError never includes the secret or body", async () => {
  const secret = "whsec_SUPERSECRET";
  const body = '{"secretbody":true}';
  const r = await deliverOnce({ url: "u", secret, eventId: "e", body, nowMs: 1, post: async () => ({ error: "x".repeat(500) }) });
  const s = nextState({ attempts: 0 }, r, 1);
  assert.ok(s.lastError!.length <= 200);
  assert.ok(!s.lastError!.includes("SUPERSECRET") && !s.lastError!.includes("secretbody"));
});
