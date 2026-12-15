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
import { CANT_READ, cantReadCard, finalIntent, loadDecision, repeatNote, showsGate, siteErrorMessage, siteErrorStop, SITE_ERROR_WAITS, snapRefusedNext, SNAP_REFUSED_MESSAGE, stuckGrace, STUCK_GRACE_NOTE, VERIFY_WAITS, verifyWallStop } from "./guard";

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

// Live run 5 (httpbin-submit-l3/l4): after "Submit order" the tab showed httpbin's JSON echo (/post). Chrome draws it itself:
// 0 controls, and it never loads further. The ~40 s wait ended in "I can't read this page yet" on a finished task.
test("a raw JSON / text document has loaded with 0 controls: no loading wait, no can't-read card", () => {
  const max = 9;
  assert.equal(loadDecision({ waits: 0, controls: 0, sig: "json", max, doc: true }), "go");
  assert.equal(loadDecision({ waits: 9, controls: 0, sig: "json", max, doc: true }), "go", "never the can't-read card");
  assert.equal(loadDecision({ waits: 0, controls: 0, sig: "json", max, doc: false }), "wait", "an HTML page with 0 controls still waits (WhatsApp's splash)");
  assert.equal(loadDecision({ waits: 9, controls: 0, sig: "json", max }), "cant_read");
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

test("live run 5: the final check is told, as a code fact, that the tab is a raw JSON / text document", () => {
  assert.equal(finalIntent("httpbin form submit"), "The whole task is finished: httpbin form submit");
  const raw = finalIntent("httpbin form submit", true);
  assert.match(raw, /^The whole task is finished: httpbin form submit \(Code fact: the tab now shows a plain JSON \/ text document/);
  assert.ok(raw.length < 400);
});

test("live run 7 (ti-drag): the final check is told, as a code fact, that the DRAG changed the items", () => {
  const drop = finalIntent("drag A onto B", false, true);
  assert.match(drop, /^The whole task is finished: drag A onto B \(Code fact: the last step was a DRAG/);
  assert.match(drop, /hidden item labels are no reason for unsure/);
  assert.doesNotMatch(finalIntent("drag A onto B"), /Code fact/, "no fact without a standing drop");
  assert.ok(finalIntent("x", true, true).includes("plain JSON") && finalIntent("x", true, true).includes("DRAG"), "both facts");
});

// Live runs 5 and 6 (myntra-shoes, L1): the site sent an error document (no control); the run waited ~40 s and then said
// "I can't read this page yet. Open or reload it", as if it were loading. An HTTP error status with no control stops plainly.
test("run 6: an error document (HTTP 4xx/5xx, no control) stops with the site's answer after a short wait, never 'can't read yet'", () => {
  assert.equal(siteErrorStop({ status: 403, controls: 0, waits: 0 }), false, "the first looks still wait (a page may draw itself)");
  assert.equal(siteErrorStop({ status: 403, controls: 0, waits: SITE_ERROR_WAITS }), true);
  assert.equal(siteErrorStop({ status: 503, controls: 0, waits: 9 }), true);
  assert.equal(siteErrorStop({ status: 200, controls: 0, waits: 9 }), false, "a 200 page with no control is the loading wait's");
  assert.equal(siteErrorStop({ status: undefined, controls: 0, waits: 9 }), false, "no status: no claim");
  assert.equal(siteErrorStop({ status: 404, controls: 3, waits: 9 }), false, "a 404 page with controls is acted on");
  const m = siteErrorMessage("www.myntra.com", 403);
  assert.match(m, /^www\.myntra\.com answered with an error page \(HTTP 403\): it refused this browser\./);
  assert.ok(!m.includes(CANT_READ));
  assert.match(siteErrorMessage("x.test", 502), /fault on its side/);
  // Live run 6: myntra's bare error page whatever its status (siteErrorPageOf: its error sentence, no control at all).
  assert.equal(siteErrorStop({ status: 200, controls: 0, waits: SITE_ERROR_WAITS, errorPage: true }), true, "a 200 error page is the site's answer too");
  assert.equal(siteErrorStop({ status: undefined, controls: 0, waits: SITE_ERROR_WAITS, errorPage: true }), true);
  assert.equal(siteErrorStop({ status: 200, controls: 0, waits: 1, errorPage: true }), false, "the first looks still wait");
  assert.equal(siteErrorStop({ status: 200, controls: 2, waits: 9, errorPage: true }), false, "never on a page with controls");
  const own = siteErrorMessage("www.myntra.com", 200);
  assert.match(own, /^www\.myntra\.com answered with its own error page/);
  assert.ok(!own.includes("HTTP") && !own.includes(CANT_READ));
});

// Live run 6 (docs-three-pages): refused snapshot frames left the run silent. One more look, then plain words.
test("run 6: a refused snapshot is looked at once more, a second in a row stops in plain words", () => {
  assert.equal(snapRefusedNext(1), "again");
  assert.equal(snapRefusedNext(2), "stop");
  assert.match(SNAP_REFUSED_MESSAGE, /^I could not read this page/);
});

test("live run 7 (ae-search-l1): a verifying interstitial stops only after its load looks, and only with no control", () => {
  assert.equal(VERIFY_WAITS, 6);
  for (let n = 0; n < VERIFY_WAITS; n++) assert.equal(verifyWallStop({ verifying: true, controls: 0, waits: n }), false, `look ${n}: it may still pass`);
  assert.equal(verifyWallStop({ verifying: true, controls: 0, waits: VERIFY_WAITS }), true);
  assert.equal(verifyWallStop({ verifying: true, controls: 0, waits: 9 }), true, "at the end of the wait: never the loading card");
  assert.equal(verifyWallStop({ verifying: true, controls: 1, waits: 9 }), false);
  assert.equal(verifyWallStop({ verifying: false, controls: 0, waits: 9 }), false);
});
