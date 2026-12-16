import assert from "node:assert/strict";
import { test } from "node:test";
import type { Tx } from "@orchesh/db";
import { startRefusal } from "./guards";
import { serverRunsOn } from "./registry";

const RUN = "44444444-4444-4444-8444-444444444444";

/** A fake `withUser`: the runs table under owner_only RLS (only the user's own rows are seen or changed). */
function rlsRuns(rows: { id: string; user_id: string; where: string }[]) {
  return async <T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> => {
    const mine = rows.filter((r) => r.user_id === userId);
    const tx = {
      select: () => ({ from: () => ({ where: () => ({ limit: async () => mine.filter((r) => r.id === RUN).map((r) => ({ w: r.where })) }) }) }),
      update: () => ({ set: (v: { where: string }) => ({ where: () => ({ returning: async () => mine.filter((r) => r.id === RUN).map((r) => (r.where = v.where, { id: r.id })) }) }) }),
    } as unknown as Tx;
    return fn(tx);
  };
}

// serverruns-owner-only
test("serverRuns (G4, runs.where): only the owner sees a server run; another user gets nothing and cannot mark it", async () => {
  const rows = [{ id: RUN, user_id: "user-a", where: "local" }];
  const s = serverRunsOn(rlsRuns(rows));
  assert.equal(await s.isServer(RUN, "user-a"), false, "a run starts local");
  assert.equal(await s.mark(RUN, "user-a", true), true);
  assert.equal(await s.isServer(RUN, "user-a"), true);
  assert.equal(await s.isServer(RUN, "user-b"), false, "another user: not a server run to you");
  assert.equal(await s.mark(RUN, "user-b", false), false, "another user cannot move it");
  assert.equal(rows[0]!.where, "server");
  assert.equal(await serverRunsOn(async () => { throw new Error("db down"); }).isServer(RUN, "user-a"), false, "a failed read is not a server run");
});

// start-refuses-second-device
test("start: refused when the run is already in the server browser or has a device socket (the user's extension)", () => {
  assert.equal(startRefusal({ hasSocket: false, isServerRun: false }), null);
  assert.match(startRefusal({ hasSocket: true, isServerRun: false }) ?? "", /already open in your own Chrome/);
  assert.match(startRefusal({ hasSocket: false, isServerRun: true }) ?? "", /already in the FINORCH browser/);
  assert.ok(startRefusal({ hasSocket: true, isServerRun: true }));
});

// startcard-placed-run-may-start
test("isLive (D-startcard1): a run placed in the live browser may start once; one with a live browser up already may not", async () => {
  const rows = [{ id: RUN, user_id: "user-a", where: "server" }];
  let up = false;
  const s = serverRunsOn(rlsRuns(rows), async () => up);
  assert.equal(await s.isServer(RUN, "user-a"), true, "placed in the live browser at creation");
  assert.equal(await s.isLive(RUN, "user-a"), false, "nothing started there yet: the start is not a second device");
  up = true;
  assert.equal(await s.isLive(RUN, "user-a"), true, "an open task or a bound device: a second start is refused");
  assert.equal(await s.isLive(RUN, "user-b"), false, "another user: not theirs");
  rows[0]!.where = "local";
  assert.equal(await s.isLive(RUN, "user-a"), false, "a local run never has a live browser");
  assert.equal(await serverRunsOn(async () => { throw new Error("db down"); }).isLive(RUN, "user-a"), false);
});
