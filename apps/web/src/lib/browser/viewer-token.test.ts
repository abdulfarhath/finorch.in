import assert from "node:assert/strict";
import { test } from "node:test";
import { mayStream } from "./stream-rules";
import { signViewerToken, verifyViewerToken } from "./viewer-token";

const secret = "k".repeat(32);
const RUN = "33333333-3333-4333-8333-333333333333";

// viewer-token-refused-for-other-user
test("viewer token: refused for another user, another run, a bad signature or after 60 s", () => {
  const tok = signViewerToken({ userId: "user-a", runId: RUN, secret, now: 1000 });
  assert.deepEqual(verifyViewerToken(tok, { userId: "user-a", secret, now: 2000 }), { ok: true, userId: "user-a", runId: RUN, jti: (verifyViewerToken(tok, { userId: "user-a", secret, now: 2000 }) as { jti: string }).jti, exp: 1000 + 60_000 });
  assert.deepEqual(verifyViewerToken(tok, { userId: "user-b", secret, now: 2000 }), { ok: false, reason: "other_user" });
  assert.deepEqual(verifyViewerToken(tok, { userId: "user-a", runId: "other", secret, now: 2000 }), { ok: false, reason: "other_run" });
  assert.deepEqual(verifyViewerToken(tok, { userId: "user-a", secret, now: 1000 + 61_000 }), { ok: false, reason: "expired" });
  assert.deepEqual(verifyViewerToken(tok, { userId: "user-a", secret: "z".repeat(32), now: 2000 }), { ok: false, reason: "bad_signature" });
  const forged = `${Buffer.from(`v2.user-b.${RUN}.9999999999999.abc`).toString("base64url")}.${tok.split(".")[1]}`;
  assert.equal(verifyViewerToken(forged, { userId: "user-b", secret, now: 2000 }).ok, false, "a body swapped under the old signature fails");
  assert.equal(verifyViewerToken("junk", { userId: "user-a", secret }).ok, false);
});

test("stream: the relay opens only for the signed-in owner of a server run", () => {
  const tok = signViewerToken({ userId: "user-a", runId: RUN, secret });
  const mine = (r: string, u: string) => r === RUN && u === "user-a";
  assert.equal(mayStream({ token: tok, userId: "user-a", secret, run: mine }).ok, true);
  assert.deepEqual(mayStream({ token: tok, userId: "user-b", secret, run: mine }), { ok: false, why: "other_user" });
  assert.deepEqual(mayStream({ token: tok, userId: null, secret, run: mine }), { ok: false, why: "not signed in" });
  assert.deepEqual(mayStream({ token: null, userId: "user-a", secret, run: mine }), { ok: false, why: "no token" });
  assert.deepEqual(mayStream({ token: tok, userId: "user-a", secret, run: () => false }), { ok: false, why: "not a server run of this user" });
});

// viewer-token-single-use
test("viewer token: the same token opens one socket only; another token still works", () => {
  const mine = (r: string, u: string) => r === RUN && u === "user-a";
  const t1 = signViewerToken({ userId: "user-a", runId: RUN, secret });
  const t2 = signViewerToken({ userId: "user-a", runId: RUN, secret });
  assert.equal(mayStream({ token: t1, userId: "user-a", secret, run: mine }).ok, true);
  assert.deepEqual(mayStream({ token: t1, userId: "user-a", secret, run: mine }), { ok: false, why: "token already used" });
  assert.equal(mayStream({ token: t2, userId: "user-a", secret, run: mine }).ok, true, "a fresh token is a new id");
});

test("viewer token: a refused try (another user) does not spend the token", () => {
  const mine = (r: string, u: string) => r === RUN && u === "user-a";
  const t = signViewerToken({ userId: "user-a", runId: RUN, secret });
  assert.equal(mayStream({ token: t, userId: "user-b", secret, run: mine }).ok, false);
  assert.equal(mayStream({ token: t, userId: "user-a", secret, run: mine }).ok, true);
});
