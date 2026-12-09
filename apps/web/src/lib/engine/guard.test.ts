/**
 * M3 C3 + C5 (owner, 6 Dec 2026).
 * C3 "never silent": run …4642 stayed `queued` while the log said "page loading (0 controls), look again in 2 s / 4 s"
 * again and again; the user got no message. The loading wait count lived in memory and a socket reconnect reset it.
 * Now the count is in the durable training state and the end of the wait posts a card with two buttons.
 * C5 loop guard: run …cc9d said 'You already did "open chinnu chat from chats list" … It worked: 35 new element(s)
 * appeared … Act on those' and the explorer answered STUCK. Now the note says plainly the act WORKED and the page
 * changed, and one STUCK right after it is sent back once before the human step.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Snapshot } from "@orchesh/snapshot";
import { CANT_READ, cantReadCard, loadDecision, repeatNote, showsGate, stuckGrace, STUCK_GRACE_NOTE } from "./guard";

const RUN = "0190a000-0000-7000-8000-000000000031";

test("C3: the loading wait counts in durable state, so a reconnect does not restart it; 0 controls at the end = can't read", () => {
  const max = 6;
  // A fresh connection reads the same `waits` from loop_state: after `max` waits the page is given up, not waited for again.
  const seq = [0, 1, 2, 3, 4, 5].map((w) => loadDecision({ waits: w, controls: 0, sig: "p1", max }));
  assert.deepEqual(seq, ["wait", "wait", "wait", "wait", "wait", "wait"]);
  assert.equal(loadDecision({ waits: 6, controls: 0, sig: "p1", max }), "cant_read");
  assert.equal(loadDecision({ waits: 6, controls: 1, sig: "p1", max }), "few_ok"); // a one-button page goes to the AI
  assert.equal(loadDecision({ waits: 3, controls: 2, sig: "p1", max }), "go");
  assert.equal(loadDecision({ waits: undefined, controls: 0, sig: "p1", loadedSig: "p1", max }), "go");
});

// D-integ-free-nohost: a Submit page with one button was taken for a loading page by the replay self-heal; its look was
// refused (the gate was open) and the run went to needs_repair instead of asking at Submit.
test("a page that shows a gate has loaded, whatever its control count (no loading wait on a one-button Submit page)", () => {
  const page = (els: Snapshot["els"]): Snapshot => ({ page_sig: "p2", url_path: "/", els, text_hashes: [] });
  const submit = page([{ id: 0, role: "heading", label: "File return" }, { id: 1, role: "button", label: "Submit" }]);
  const next = page([{ id: 0, role: "heading", label: "Return, step 1" }, { id: 1, role: "button", label: "Next" }]);
  assert.equal(showsGate(submit), true);
  assert.equal(showsGate(next), false);
  assert.equal(loadDecision({ waits: 0, controls: 1, sig: "p2", max: 8, gate: showsGate(submit) }), "go");
  assert.equal(loadDecision({ waits: 0, controls: 1, sig: "p2", max: 8, gate: showsGate(next) }), "wait", "a one-button page with no gate still waits");
  assert.equal(loadDecision({ waits: 0, controls: 0, sig: "p2", max: 8, gate: false }), "wait");
});

test("C3: the can't-read card says it in plain words and has [I opened it] and [try again] for the run", () => {
  const c = cantReadCard(RUN);
  assert.equal(c.t, "text");
  assert.ok(c.data.markdown.startsWith(CANT_READ));
  assert.equal(CANT_READ, "I can't read this page yet.");
  assert.deepEqual(c.data.pageLoad, { runId: RUN });
});

test("C5: a repeat that changed the page is reported as WORKED, with no invitation to STUCK", () => {
  const n = repeatNote("open chinnu chat from chats list", 2, { fresh: 35, newPage: false });
  assert.equal(n.worked, true);
  assert.match(n.text, /"open chinnu chat from chats list" WORKED/);
  assert.match(n.text, /35 new element/);
  assert.match(n.text, /page changed/);
  assert.doesNotMatch(n.text, /STUCK if nothing fits/);
  assert.ok(n.text.length <= 300);
  const p = repeatNote("open settings", 1, { fresh: 0, newPage: true });
  assert.equal(p.worked, true);
  assert.match(p.text, /WORKED/);
  const none = repeatNote("press send", 1, { fresh: 0, newPage: false });
  assert.equal(none.worked, false);
  assert.match(none.text, /did not change/);
  assert.equal(repeatNote("press send", 1, undefined).worked, false);
});

test("C5: one STUCK right after a 'worked' note gets one more step; a later STUCK goes to the human step", () => {
  assert.equal(stuckGrace({ repeatWorkedAt: 7, acts: 7 }), true);
  assert.equal(stuckGrace({ repeatWorkedAt: 7, acts: 8 }), false, "an act ran since the note");
  assert.equal(stuckGrace({ repeatWorkedAt: undefined, acts: 7 }), false);
  assert.match(STUCK_GRACE_NOTE, /worked/i);
});
