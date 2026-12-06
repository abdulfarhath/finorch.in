// D-rev20 (review 1 + 2): a run that loses its browser (another chat took it, the socket dropped) or its tab waits for
// the user (waiting_human, gate SETUP) instead of being lost; input in its chat sends its `start` again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BROWSER_GRACE_MS, holdLine, holdsOnLoss, heldResult, needsStartAgain } from "./socket-gone.ts";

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
