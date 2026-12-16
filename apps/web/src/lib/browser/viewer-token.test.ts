import assert from "node:assert/strict";
import { test } from "node:test";
import { mayStream } from "./stream-rules";

const RUN = "33333333-3333-4333-8333-333333333333";

/**
 * The claim the app wires is ONE database update (packages/db claimViewerToken, proven in browser-runs.test.ts): unused,
 * unexpired, of this user. This fake keeps the same rules so the relay's order of checks is tested here.
 */
function tokens() {
  const rows = new Map<string, { userId: string; runId: string; exp: number; used: boolean }>();
  let n = 0;
  return {
    issue: (userId: string, runId: string, exp = Date.now() + 60_000) => {
      const t = `tok${++n}`.padEnd(43, "x");
      rows.set(t, { userId, runId, exp, used: false });
      return t;
    },
    claim: async (token: string, userId: string) => {
      const r = rows.get(token);
      if (!r || r.used || r.userId !== userId || r.exp < Date.now()) return null;
      r.used = true;
      return { runId: r.runId };
    },
  };
}

test("stream: the relay opens only for the signed-in owner of a server run", async () => {
  const k = tokens();
  const mine = (r: string, u: string) => r === RUN && u === "user-a";
  assert.equal((await mayStream({ token: k.issue("user-a", RUN), userId: "user-a", claim: k.claim, run: mine })).ok, true);
  assert.deepEqual(await mayStream({ token: k.issue("user-a", RUN), userId: "user-b", claim: k.claim, run: mine }), { ok: false, why: "bad token" });
  assert.deepEqual(await mayStream({ token: k.issue("user-a", RUN), userId: null, claim: k.claim, run: mine }), { ok: false, why: "not signed in" });
  assert.deepEqual(await mayStream({ token: null, userId: "user-a", claim: k.claim, run: mine }), { ok: false, why: "no token" });
  assert.deepEqual(await mayStream({ token: k.issue("user-a", RUN), userId: "user-a", claim: k.claim, run: () => false }), { ok: false, why: "not a server run of this user" });
  assert.deepEqual(await mayStream({ token: k.issue("user-a", RUN, Date.now() - 1), userId: "user-a", claim: k.claim, run: mine }), { ok: false, why: "bad token" }, "expired");
});

// viewer-token-single-use
test("viewer token: the same token opens one socket only; another token still works", async () => {
  const k = tokens();
  const mine = (r: string, u: string) => r === RUN && u === "user-a";
  const t1 = k.issue("user-a", RUN);
  const t2 = k.issue("user-a", RUN);
  assert.equal((await mayStream({ token: t1, userId: "user-a", claim: k.claim, run: mine })).ok, true);
  assert.deepEqual(await mayStream({ token: t1, userId: "user-a", claim: k.claim, run: mine }), { ok: false, why: "bad token" });
  assert.equal((await mayStream({ token: t2, userId: "user-a", claim: k.claim, run: mine })).ok, true, "a fresh token is a new id");
});

// viewer-token-refused-for-other-user
test("viewer token: a refused try (another user) does not spend the token", async () => {
  const k = tokens();
  const mine = (r: string, u: string) => r === RUN && u === "user-a";
  const t = k.issue("user-a", RUN);
  assert.equal((await mayStream({ token: t, userId: "user-b", claim: k.claim, run: mine })).ok, false);
  assert.equal((await mayStream({ token: t, userId: "user-a", claim: k.claim, run: mine })).ok, true);
});
