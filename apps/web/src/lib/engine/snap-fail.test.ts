// M9 H2 (run 01a2486c): after a hint the run tab was held (the side panel's human step), the start-page snapshot
// WAIT came back "human_step" four times, and the run paused with "The page of web.whatsapp.com did not load in the
// run tab" while the page was fine. Only a real no-page reply counts now; a held tab or a gate is looked at again.
import assert from "node:assert/strict";
import { test } from "node:test";
import { failureClass, KNOWN_LOOK_RETRIES, knownPageLook, LOST_LOOKS_MAX, lostLook, NO_PAGE_PAUSE_AT, RELOOK_MS, snapFailStep } from "./snap-fail";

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

// D-rev23 (review of D-core2-5h): lost looks (no_page / snapshot_failed) do not prove the tab is gone: a slow page
// (a government portal, a PDF) answers no_page for a while. They look again with a growing wait (5 s, doubling, at
// most 60 s), and after LOST_LOOKS_MAX the run waits for the user as "could not open" (A1 SETUP). The tab hold comes
// only from the extension's `tab_gone` (a fact). Never a 5 s loop for ever.
test("D-rev23: replay lost looks back off, then give up into the could-not-open wait", () => {
  let fails = 0;
  const waits: number[] = [];
  for (;;) {
    const s = lostLook(fails);
    if (s.do === "give_up") break;
    waits.push(s.ms);
    fails = s.fails;
    assert.ok(waits.length < 50, "bounded");
  }
  assert.equal(waits.length, LOST_LOOKS_MAX - 1);
  assert.deepEqual(waits.slice(0, 4), [5_000, 10_000, 20_000, 40_000], "doubling from 5 s");
  assert.ok(waits.every((w) => w <= 60_000), "at most 60 s between looks");
  const total = waits.reduce((a, b) => a + b, 0);
  assert.ok(total >= 120_000 && total <= 10 * 60_000, `a slow page gets minutes, not 15 s: ${total} ms`);
  assert.deepEqual(lostLook(0), { do: "retry", fails: 1, ms: 5_000 }, "after a good look the count starts again");
});

// Live run 10 (weather-hyderabad): the look after a step answered snapshot_failed (the tab kept loading); the run held the
// page it had read and dropped the reply: "running" with no word for 90 s. A failed look on a known page is asked again
// twice, then the run goes on with that page; a held tab stays the owner's.
test("live run 10: a failed look on a page the run holds: two looks again (3 s, 6 s), then go on; held is not a failure", () => {
  assert.equal(KNOWN_LOOK_RETRIES, 2);
  assert.deepEqual(knownPageLook("snapshot_failed", 0), { do: "retry", fails: 1, ms: 3000 });
  assert.deepEqual(knownPageLook("no_page", 1), { do: "retry", fails: 2, ms: 6000 });
  assert.deepEqual(knownPageLook("snapshot_failed", 2), { do: "go_on", fails: 0 });
  assert.deepEqual(knownPageLook(undefined, 2), { do: "go_on", fails: 0 });
  for (const f of ["human_step", "paused", "taken_over", "gate"]) assert.deepEqual(knownPageLook(f, 1), { do: "held", fails: 1 });
});
