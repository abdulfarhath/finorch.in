/**
 * CORE3-A2 bench: the explorer does the job itself (plan rows 2, 3, 9 + the owner's "batched safe acts").
 * search-enter-submits, suggestion-close-is-not-search-done, result-list-picks-first, no-human-step-for-plain-clicks,
 * stuck-enters-ladder, pii-number-is-masked, batch-type-and-enter-one-call, batch-stops-at-submit-gate.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { lastRun, ytOrder } from "../harness/flows";
import { liteScript, siteScript, viewOf, whatsappScript, youtubeScript, type ExploreAnswer, type ExplorerView } from "../harness/explorer-policy";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const YT = "play husn song on youtube";
const WA = "message chinnu saying hi on whatsapp";

type Do = { op: string; submit?: boolean; target_id?: number };
const dos = (w: World) => w.ext.framesIn.filter((f) => f.frame.t === "do").map((f) => (f.frame as unknown as { act: Do }).act);
const stuckFrames = (w: World) => w.ext.framesIn.filter((f) => f.frame.t === "stuck").length;
const explorerCalls = (w: World) => w.model.byTool("explore_act");
const watching = (w: World) => String(w.probe(w.ext.tab)?.watching ?? "");

/** A policy that wraps the site scripts and may answer with a LIST of acts (the batched answer). */
function listPolicy(f: (v: ExplorerView, one: ExploreAnswer) => ExploreAnswer[]) {
  const base = siteScript({ wa: whatsappScript(), yt: youtubeScript(), lite: liteScript() });
  return (req: Parameters<typeof base>[0]) => ({ acts: f(viewOf(req), base(req)) });
}

scenario("search-enter-submits", {}, async (w) => {
  // A search box (markup: the search landmark) is typed with Enter by code. The model never looks for the button.
  await ytOrder(w, YT);
  assert.ok(dos(w).some((a) => a.op === "TYPE" && a.submit === true), "the TYPE of the search carries submit (Enter)");
  const clicks = w.ext.acts.filter((a) => a.op === "CLICK" && a.label === "Search");
  assert.deepEqual(clicks, [], "no click on the Search button: Enter ran the search");
  assert.match(watching(w), /^Now playing husn/i);
});

scenario("suggestion-close-is-not-search-done", { world: { yt: { suggest: true, enterIgnored: true } } }, async (w) => {
  // The page ignores Enter; the first press on Search only closes the suggestion list (the page changes, the search
  // does not run). That press is NOT a done search: the retry is not blocked as "repeating" and the run goes on.
  await ytOrder(w, YT);
  const presses = w.ext.acts.filter((a) => a.op === "CLICK" && a.label === "Search").length;
  assert.ok(presses >= 2, `the Search button was pressed again after the suggestions closed (${presses} presses)`);
  assert.match(watching(w), /^Now playing husn/i, "the run reached the video");
  assert.equal(stuckFrames(w), 0, "no human step");
});

scenario("result-list-picks-first", { world: { explorer: { yt: youtubeScript({ clickFirstResult: true }) } } }, async (w) => {
  // The prompt tells the model to pick the first visible match of a result list (not STUCK, no [session.x] tag needed).
  await ytOrder(w, YT);
  const system = explorerCalls(w)[0]!.system;
  assert.match(system, /FIRST visible/);
  assert.match(system, /first result/);
  assert.doesNotMatch(system, /two elements fit equally/);
  assert.match(watching(w), /^Now playing/);
  assert.equal(stuckFrames(w), 0);
});

scenario("no-human-step-for-plain-clicks", { world: { yt: { suggest: true, enterIgnored: true } } }, async (w) => {
  // A plain click that did nothing the first time goes down the code's ladder; the user is never asked for it.
  await ytOrder(w, YT);
  assert.equal(stuckFrames(w), 0, "no stuck frame");
  const cards = await w.human.cards();
  assert.ok(!cards.some((c) => c.t === "your_turn"), "no 'your turn' card for an easy click");
  assert.equal((await lastRun(w))?.status, "done");
});

scenario("stuck-enters-ladder", {
  world: {
    explorer: {
      // The model answers STUCK on a list of equal results the first time; with the re-ask note it picks the first.
      yt: (v) => {
        if (v.url.startsWith("/results") && !/FIRST visible/.test(v.lastError)) return { op: "STUCK", reason: "two results fit equally" };
        return youtubeScript({ clickFirstResult: true })(v);
      },
    },
  },
}, async (w) => {
  await ytOrder(w, YT);
  assert.equal(stuckFrames(w), 0, "STUCK did not open a human step");
  assert.match(watching(w), /^Now playing/);
  const stuckAnswers = explorerCalls(w).filter((r) => /did not run|FIRST visible/.test(r.user)).length;
  assert.ok(stuckAnswers >= 1, "the model was asked again with the ladder's note");
});

scenario("stuck-twice-goes-to-the-human", {
  world: { explorer: { yt: (v) => (v.url.startsWith("/results") ? { op: "STUCK", reason: "nothing fits" } : youtubeScript()(v)) } },
  invariants: false,
}, async (w) => {
  // The ladder is one fresh look and one re-ask; a second STUCK on the same page is the human's.
  await ytOrder(w, YT);
  assert.equal(stuckFrames(w), 1, "one human step after the ladder");
});

scenario("pii-number-is-masked", {
  world: {
    explorer: {
      // The model names the video with a long number in its step words (a title, an id): the next request carries it.
      yt: (v) => {
        const a = youtubeScript({ clickFirstResult: true })(v);
        return a.op === "CLICK" ? { ...a, reason: "play video 482190635712" } : a;
      },
    },
  },
}, async (w) => {
  await ytOrder(w, YT);
  const texts = explorerCalls(w).map((r) => r.text).join("\n");
  assert.doesNotMatch(texts, /482190635712/, "the number never reached the model");
  assert.match(texts, /\[number\]/, "it was masked, not refused");
  assert.equal(stuckFrames(w), 0, "the call was not refused: no human step");
  assert.match(watching(w), /^Now playing/);
});

scenario("batch-type-and-enter-one-call", { world: { yt: { enterIgnored: true } } }, async (w) => {
  // One answer holds two acts: TYPE the search, then press the Search button (the page ignores Enter). Code does both
  // in order, each checked and saved on its own, from ONE model call on the start page.
  w.model.use({ explore_act: listPolicy((v, one) => {
    const btn = v.rows.find((r) => r.role === "button" && r.label === "Search");
    return one.op === "TYPE" && btn ? [one, { op: "CLICK", target_id: btn.id, reason: "start the search" }] : [one];
  }) });
  await ytOrder(w, YT);
  const onHome = explorerCalls(w).filter((r) => viewOf(r).url === "/").length;
  assert.equal(onHome, 1, "one model call on the start page");
  assert.ok(w.ext.acts.some((a) => a.op === "CLICK" && a.label === "Search"), "the second act ran");
  assert.match(watching(w), /^Now playing/);
});

scenario("batch-stops-at-submit-gate", {}, async (w) => {
  // [type the message, click Send] in one answer: the message is typed, Send is a gate (D-cc2): nothing is sent before
  // the owner's Yes.
  let batched = 0;
  w.model.use({ explore_act: listPolicy((v, one) => {
    const send = v.rows.find((r) => r.role === "button" && r.label === "Send");
    if (one.op === "TYPE" && /type the message/.test(one.reason) && send) { batched++; return [one, { op: "CLICK", target_id: send.id, reason: "send the message" }]; }
    return [one];
  }) });
  await w.human.say(WA);
  assert.ok(batched >= 1, "the model sent a list that ends with Send");
  assert.equal(w.sent().length, 0, "nothing is sent before Yes");
  assert.equal((await lastRun(w))?.status, "ready_to_submit", "the run waits at the Send question");
});
