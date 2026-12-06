// D-rev20 (review 1 + 2): a run that loses its browser (another chat took it, the socket dropped) or its tab waits for
// the user (waiting_human, gate SETUP) instead of being lost; input in its chat sends its `start` again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BROWSER_GRACE_MS, holdLine, holdStep, holdsOnLoss, heldResult, isHoldGate, needsStartAgain, nextInQueue, lateStep, TOLD_TURN_MS, toldStep } from "./socket-gone.ts";

test("review 1: a running or waiting run that loses its socket is held; paused, repair, review and ended runs are not", () => {
  assert.equal(holdsOnLoss("running"), true);
  assert.equal(holdsOnLoss("waiting_human"), true);
  for (const s of ["queued", "paused", "needs_repair", "ready_to_submit", "done", "failed", "stopped"]) assert.equal(holdsOnLoss(s), false, s);
  assert.equal(holdsOnLoss("waiting_human", "stuck"), false, "a training run on a human step already waits for the user");
});

test("review 1: a short drop (worker restart, network) reconnects before the hold: there is a grace time", () => {
  assert.ok(BROWSER_GRACE_MS >= 3_000 && BROWSER_GRACE_MS <= 30_000);
});

test("review 1 + 2: the chat line says why the run waits, in plain words", () => {
  assert.match(holdLine("browser"), /waiting for the browser/);
  assert.match(holdLine("tab"), /^the tab closed\./);
  assert.match(holdLine("tab"), /use this tab/, "phase 2: the tab hold says how to go on: [use this tab]");
});

test("review 1 (busy rule): input in chat A sends A's start again only when A is open and has no socket", () => {
  assert.equal(needsStartAgain("waiting_human", false), true);
  assert.equal(needsStartAgain("running", false), true);
  assert.equal(needsStartAgain("ready_to_submit", false), true);
  assert.equal(needsStartAgain("running", true), false, "the socket is there: nothing to send");
  for (const s of ["queued", "paused", "needs_repair", "done", "failed", "stopped"]) assert.equal(needsStartAgain(s, false), false, s);
});

test("review 2: a `tab_gone` result reaches the loop as a held act (it did not run; the run waits, never re-picks a tab)", () => {
  assert.deepEqual(heldResult({ ok: false, failure: "tab_gone" }), { ok: false, failure: "paused" });
  assert.equal(heldResult({ ok: false, failure: "no_page" }), null);
  assert.equal(heldResult({ ok: true }), null);
});

// ── CORE2-5 phase 2: hold marker and the browser queue ────────────────────────────────────────────────────────────

test("phase 2: a browser/tab hold is marked on its SETUP gate; an A1 SETUP wait (token cap, site rule) is not", () => {
  assert.equal(isHoldGate("SETUP", holdStep("browser")), true);
  assert.equal(isHoldGate("SETUP", holdStep("tab")), true);
  assert.equal(isHoldGate("SETUP", null), false, "an A1 wait ends only by the user's continue, never by a reconnect");
  assert.equal(isHoldGate("LOGIN", holdStep("browser")), false);
  assert.notEqual(holdStep("browser"), holdStep("tab"));
});

test("D-rev21: the browser queue tells the oldest waiting run; paused runs are passed over, never a stop", () => {
  const t0 = new Date("2026-12-07T10:00:00Z").getTime();
  const at = (s: number) => new Date(t0 + s * 1000);
  const B = holdStep("browser");
  const rows = [
    { runId: "p", stepId: B, openedAt: at(0), status: "paused" },
    { runId: "b", stepId: B, openedAt: at(20), status: "waiting_human" },
    { runId: "a", stepId: B, openedAt: at(10), status: "waiting_human" },
    { runId: "t", stepId: holdStep("tab"), openedAt: at(1), status: "waiting_human" },
    { runId: "s", stepId: null, openedAt: at(0), status: "waiting_human" },
  ];
  assert.deepEqual(nextInQueue(rows, t0 + 60_000), { tell: "a", late: [] });
  assert.deepEqual(nextInQueue([], t0), { tell: null, late: [] });
});

test("D-rev21: one told run at a time; after TOLD_TURN_MS it loses its turn and the next one is told", () => {
  const t0 = new Date("2026-12-07T10:00:00Z").getTime();
  const B = holdStep("browser");
  const rows = [
    { runId: "a", stepId: toldStep(B, t0), openedAt: new Date(t0 - 5000), status: "waiting_human" },
    { runId: "b", stepId: B, openedAt: new Date(t0 - 1000), status: "waiting_human" },
  ];
  assert.deepEqual(nextInQueue(rows, t0 + 60_000), { tell: null, late: [] }, "a still has its turn");
  assert.deepEqual(nextInQueue(rows, t0 + TOLD_TURN_MS), { tell: "b", late: ["a"] }, "a waited too long: b is told");
  assert.deepEqual(nextInQueue([{ ...rows[0]!, stepId: lateStep(B) }], t0), { tell: "a", late: [] }, "a late run gets a turn again when it is the only one");
  assert.deepEqual(nextInQueue([{ ...rows[0]!, status: "stopped" }, rows[1]!], t0 + 1000), { tell: "b", late: [] }, "a told run that ended does not block");
  assert.equal(isHoldGate("SETUP", toldStep(B, t0)), true, "a told hold still ends on reconnect");
  assert.equal(isHoldGate("SETUP", lateStep(B)), true);
});

