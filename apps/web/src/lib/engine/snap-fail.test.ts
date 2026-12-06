// M9 H2 (run 01a2486c): after a hint the run tab was held (the side panel's human step), the start-page snapshot
// WAIT came back "human_step" four times, and the run paused with "The page of web.whatsapp.com did not load in the
// run tab" while the page was fine. Only a real no-page reply counts now; a held tab or a gate is looked at again.
import assert from "node:assert/strict";
import { test } from "node:test";
import { failureClass, lostLook, NO_PAGE_PAUSE_AT, RELOOK_MS, snapFailStep } from "./snap-fail";

const RUNNING = { status: "running", phase: "explore" } as const;

test("H2: a held tab (human step, paused, taken over) or a gate is looked at again after 1 s and never counted", () => {
  for (const f of ["human_step", "paused", "taken_over", "gate"]) {
    assert.equal(failureClass(f), "held");
    assert.deepEqual(snapFailStep(f, 3, RUNNING), { do: "relook", fails: 3, ms: RELOOK_MS });
  }
  assert.equal(RELOOK_MS, 1000);
});

test("H2: only no_page, snapshot_failed, exec_error and unknown codes count toward the pause", () => {
  for (const f of ["no_page", "snapshot_failed", "exec_error", "something_new", undefined]) {
    assert.equal(failureClass(f), "no_page");
    assert.deepEqual(snapFailStep(f, 0, RUNNING), { do: "retry", fails: 1, ms: 3000 });
  }
  assert.deepEqual(snapFailStep("snapshot_failed", NO_PAGE_PAUSE_AT - 1, RUNNING), { do: "pause", fails: 0 });
});

test("H2: the 'did not load' card is posted only while the run is running and exploring", () => {
  const last = NO_PAGE_PAUSE_AT - 1;
  assert.deepEqual(snapFailStep("no_page", last, { status: "waiting_human", phase: "explore" }), { do: "quiet", fails: 0 });
  assert.deepEqual(snapFailStep("no_page", last, { status: "running", phase: "stuck" }), { do: "quiet", fails: 0 });
  assert.deepEqual(snapFailStep("no_page", last, undefined), { do: "quiet", fails: 0 });
});

test("H2: a held tab of a run that ended (or is gone) is not looked at again", () => {
  assert.deepEqual(snapFailStep("human_step", 2, { status: "stopped", phase: "explore" }), { do: "quiet", fails: 0 });
  assert.deepEqual(snapFailStep("paused", 2, undefined), { do: "quiet", fails: 0 });
  // Review 6 Dec: a paused run is not polled (resume looks again).
  assert.deepEqual(snapFailStep("paused", 2, { status: "paused", phase: "explore" }), { do: "quiet", fails: 0 });
});

test("review 6 Dec: a new run still queued gets the 'did not load' card after 4 failed looks", () => {
  assert.deepEqual(snapFailStep("no_page", 3, { status: "queued", phase: "explore" }), { do: "pause", fails: 0 });
  assert.deepEqual(snapFailStep("human_step", 0, { status: "waiting_human", phase: "stuck" }), { do: "quiet", fails: 0 }, "no polling while waiting");
});

// D-core2-5h: a replay whose tab is gone (no tab open at all, not pinned in the extension) got `no_page` on every
// look and looked again every 5 s for ever (the bench never went idle). Now it looks again NO_PAGE_PAUSE_AT - 1
// times, then the run waits for its tab (a tab hold); a good look in between starts the count again.
test("D-core2-5h: replay lost looks: retry, then hold for the tab", () => {
  let fails = 0;
  for (let i = 1; i < NO_PAGE_PAUSE_AT; i++) {
    const s = lostLook(fails);
    assert.deepEqual(s, { do: "retry", fails: i });
    fails = s.fails;
  }
  assert.deepEqual(lostLook(fails), { do: "hold", fails: 0 });
  assert.deepEqual(lostLook(0), { do: "retry", fails: 1 }, "after the hold the count starts again");
});
