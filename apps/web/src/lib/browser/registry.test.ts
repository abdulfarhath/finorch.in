import assert from "node:assert/strict";
import { test } from "node:test";
import { startRefusal } from "./guards";
import { serverRuns } from "./registry";

const RUN = "44444444-4444-4444-8444-444444444444";

// serverruns-owner-only
test("serverRuns: only the owner sees a server run; another user gets nothing", () => {
  serverRuns.clear();
  serverRuns.set(RUN, "user-a");
  assert.equal(serverRuns.get(RUN, "user-a")?.userId, "user-a");
  assert.equal(serverRuns.get(RUN, "user-b"), undefined);
  serverRuns.delete(RUN);
  assert.equal(serverRuns.get(RUN, "user-a"), undefined);
});

// start-refuses-second-device
test("start: refused when the run is already in the server browser or has a device socket (the user's extension)", () => {
  assert.equal(startRefusal({ hasSocket: false, isServerRun: false }), null);
  assert.match(startRefusal({ hasSocket: true, isServerRun: false }) ?? "", /already open in your own Chrome/);
  assert.match(startRefusal({ hasSocket: false, isServerRun: true }) ?? "", /already in the FINORCH browser/);
  assert.ok(startRefusal({ hasSocket: true, isServerRun: true }));
});
