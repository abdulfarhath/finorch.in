/**
 * Calm chat (owner, 15 Dec 2026: "it should be asking me questions, having buttons … whenever there is a problem it
 * should show up the problem in a properly structured ui"): the problem card, the short answer with "details", and
 * the answer chips, as rendered in the chat.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NEVER_STUCK_TERMS as N } from "@orchesh/shared";
import { REGISTRY } from "./registry";
import { errorNextAction, turnNextAction } from "./renderers/run";
import { LatestOk } from "./ui";

const ID = "00000000-0000-4000-8000-000000000001";
const noop = () => {};
const node = (t: keyof typeof REGISTRY, data: unknown) => REGISTRY[t].versions[1]!.render(data, noop)!;
const html = (t: keyof typeof REGISTRY, data: unknown) => renderToStaticMarkup(node(t, data));
const latest = (t: keyof typeof REGISTRY, data: unknown) => renderToStaticMarkup(createElement(LatestOk.Provider, { value: true }, node(t, data)));
const buttons = (h: string) => [...h.matchAll(/<button[^>]*class="([^"]*)"[^>]*>([^<]*)<\/button>/g)].map((m) => ({ cls: m[1]!, text: m[2]! }));
const facts = { runLabel: "run 1", title: "t", who: "cyan", openedAt: "2026-12-15T10:00:00.000Z", deadlineAt: null, site: "www.youtube.com" };

test("a stuck step is a problem card: title, What I tried, [done] main, try again, I'll do it, stop, details", () => {
  const h = html("your_turn", { runId: ID, stepNo: 3, kind: "OTHER", facts, instructions: [
    `I could not do: open the first video. ${N.repeat("open the first video", 4, "the page did not change")}`,
    "Do this one step yourself in the site tab. I will save it.",
  ] });
  assert.match(h, /class="card tpl-say tpl-problem is-wait"/);
  assert.match(h, /<p class="tpl-problem__title">.*The page did not change<\/span><\/p>/);
  assert.match(h, /Do it in the YouTube tab, then press done\./);
  assert.match(h, /What I tried<\/p><ul class="tpl-problem__list"><li>“open the first video”, 4 times<\/li><\/ul>/);
  const b = buttons(h);
  assert.deepEqual(b.filter((x) => x.cls.includes("btn--primary")).map((x) => x.text), ["done"]);
  assert.deepEqual(b.map((x) => x.text), ["done", "try again", "I&#x27;ll do it", "stop"]);
  assert.match(h, /<details class="tpl-more"><summary>.*details<\/summary><p class="tpl-fine">I could not do: open the first video\./, "the full words sit behind details");
  assert.match(h, new RegExp(`data-turn="${ID}"`), "the side panel's link target stays");
});

test("a watchdog stop (step 0): try again is the main button and continues the run", () => {
  const h = html("your_turn", { runId: ID, stepNo: 0, kind: "OTHER", facts, instructions: [
    "Waiting for you: fix this, then press done.", N.repeat("click Search", 3, "the page gave no answer"), N.next,
  ] });
  assert.match(h, /The page did not answer/);
  assert.deepEqual(buttons(h).filter((x) => x.cls.includes("btn--primary")).map((x) => x.text), ["try again"]);
  assert.deepEqual(turnNextAction("retry", { runId: ID, stepNo: 0 }), { type: "continue", runId: ID });
  assert.deepEqual(turnNextAction("retry", { runId: ID, stepNo: 3 }), { type: "run_retry", runId: ID });
  assert.deepEqual(turnNextAction("self", { runId: ID, stepNo: 3 }), { type: "focus_tab", runId: ID });
  assert.deepEqual(turnNextAction("self", { runId: ID, stepNo: 0, useTab: true }), { type: "use_tab", runId: ID });
  assert.deepEqual(turnNextAction("stop", { runId: ID, stepNo: 3 }), { type: "run_stop", runId: ID });
  assert.deepEqual(turnNextAction("done", { runId: ID, stepNo: 3 }), { type: "continue", runId: ID });
  assert.deepEqual(turnNextAction("rules", { runId: ID, stepNo: 0 }), { type: "open_settings", page: "rules" });
});

test("a gate and a plain hold keep their one-line card (no problem card)", () => {
  const gate = html("your_turn", { runId: ID, stepNo: 2, kind: "LOGIN", facts, instructions: ["x"] });
  assert.doesNotMatch(gate, /tpl-problem/);
  const hold = html("your_turn", { runId: ID, stepNo: 0, kind: "OTHER", instructions: ["The browser is free now. Write here or press continue to go on with this task."] });
  assert.doesNotMatch(hold, /tpl-problem/);
});

test("an error card is a problem card with one main button; the whole message is under details", () => {
  const h = html("error", {
    code: "UNKNOWN", message: "the page did not change after the click (tried a pointer click, a click on the element and the Enter key)",
    canRetry: true, runId: ID,
    facts: { runLabel: "run 1", paused: false, stopped: false, stepNo: 2, stepTitle: "open the video", at: "2026-12-15T10:00:00.000Z", retryCount: 3 },
  });
  assert.match(h, /tpl-problem is-err/);
  assert.match(h, /The page did not change/);
  assert.match(h, /<li>A pointer click<\/li><li>A click on the element<\/li><li>The Enter key<\/li>/);
  assert.deepEqual(buttons(h).filter((x) => x.cls.includes("btn--primary")).map((x) => x.text), ["try again"]);
  assert.match(h, /<details class="tpl-more">.*I could not go on:<\/span> the page did not change.* Tried 3 times\./);
  assert.match(h, />edit steps<\/button>/);
  assert.deepEqual(errorNextAction("retry", { runId: ID, stepNo: 2 }), { type: "run_retry", runId: ID, fromStep: 2 });
  assert.deepEqual(errorNextAction("self", { runId: ID }), { type: "take_over", runId: ID });
  assert.deepEqual(errorNextAction("resume", { runId: ID }), { type: "open_run", runId: ID });
  assert.equal(errorNextAction("stop", {}), null, "no run: nothing to stop");
});

test("a long plain answer shows one line; the rest is under details", () => {
  const h = html("text", { markdown: "I tried this step 4 times and the page did not change, so I stopped. Please do the next step in the YouTube tab, then tell me when it is done." });
  assert.match(h, /^<article class="well card"[^>]*><p class="tpl-wrap">I tried this step 4 times and the page did not change, so I stopped\.<\/p><details class="tpl-more tpl-calm-more">/);
  assert.match(h, /<\/summary><p class="tpl-wrap">Please do the next step in the YouTube tab/);
  const short = html("text", { markdown: "Got it. I use this from the next step." });
  assert.doesNotMatch(short, /<details/);
});

test("the newest question shows its answers as chips; an older one does not; buttons cards are untouched", () => {
  const q = { markdown: "Which app should I use: WhatsApp or Telegram?" };
  const h = latest("text", q);
  assert.match(h, /<div class="tpl-chips" role="group"[^>]*><button type="button" class="tpl-chip">WhatsApp<\/button><button type="button" class="tpl-chip">Telegram<\/button><span class="tpl-chips__or">Or type your answer\.<\/span>/);
  assert.doesNotMatch(html("text", q), /tpl-chip/, "not the newest message: no chips");
  const approve = latest("text", { markdown: "Click **Send** on WhatsApp?", buttons: [
    { label: "Yes", action: { type: "approve_click", runId: ID, gateId: ID } },
    { label: "No, do this instead", action: { type: "reject_click", runId: ID, gateId: ID } },
  ] });
  assert.doesNotMatch(approve, /tpl-chip/, "a card with its own buttons keeps them");
  assert.match(approve, /btn--primary[^>]*>Yes<\/button>/);
});

test("ask_choice options (say buttons) are drawn as chips, none of them the main button", () => {
  const h = html("text", { markdown: "Which contact?\n\nOr type your answer.", buttons: [
    { label: "Chinnu", action: { type: "say", text: "Chinnu" } },
    { label: "Chinnu Work", action: { type: "say", text: "Chinnu Work" } },
  ] });
  assert.deepEqual(buttons(h).map((x) => [x.cls, x.text]), [["tpl-chip", "Chinnu"], ["tpl-chip", "Chinnu Work"]]);
});

test("a long plan is compact: +N done, the last 2 done, the step now, the next 2, +N more", () => {
  const plan = [
    ...["Open YouTube", "Accept cookies", "Click search", "Type the song"].map((text) => ({ text, state: "done" })),
    { text: "Search YouTube", state: "now" },
    ...["Open the first video", "Play the video", "Check it plays"].map((text) => ({ text, state: "todo" })),
  ];
  const h = html("run_progress", { runId: ID, facts: {
    runLabel: "run 1", title: "t", who: "cyan", mode: "training", status: "running", steps: [], totalSteps: 8, tokens: 0, elapsedSec: 1, plan,
  } });
  assert.match(h, /aria-expanded="false"[^>]*>\+2 done<\/button><ul class="tpl-plan"/);
  const items = [...h.matchAll(/<span class="tpl-plan__text">([^<]*)<\/span>/g)].map((m) => m[1]);
  assert.deepEqual(items, ["Click search", "Type the song", "Search YouTube", "Open the first video", "Play the video"]);
  assert.match(h, />\+1 more<\/button>/);
  const short = html("run_progress", { runId: ID, facts: {
    runLabel: "run 1", title: "t", who: "cyan", mode: "training", status: "running", steps: [], totalSteps: 3, tokens: 0, elapsedSec: 1, plan: plan.slice(3, 6),
  } });
  assert.doesNotMatch(short, /\+\d+ (done|more)/, "a short plan shows whole");
});
