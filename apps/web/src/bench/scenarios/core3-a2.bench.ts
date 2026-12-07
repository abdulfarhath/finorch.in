/**
 * CORE3-A2 bench: the explorer does the job itself (plan rows 2, 3, 9 + the owner's "batched safe acts").
 * search-enter-submits, suggestion-close-is-not-search-done, result-list-picks-first, no-human-step-for-plain-clicks,
 * stuck-enters-ladder, pii-number-is-masked, batch-type-and-enter-one-call, batch-stops-at-submit-gate.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { lastRun, runSkill, savedSubagent, ytOrder } from "../harness/flows";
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
  const stuckAnswers = explorerCalls(w).filter((r) => /did not run|FIRST visible/.test(r.msgs.at(-1)!)).length;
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

scenario("batch-stops-at-submit-gate", { world: { wa: { sendAlways: true } } }, async (w) => {
  // Send is visible on the empty box here (sendAlways: like Teams or Slack), so the model can name it before typing.
  // [type the message, click Send] in one answer: the message is typed, Send is a gate (D-cc2): nothing is sent before
  // the owner's Yes.
  let batched = 0;
  const sendIds = new Set<number>();
  w.model.use({ explore_act: listPolicy((v, one) => {
    const send = v.rows.find((r) => r.role === "button" && r.label === "Send");
    if (send) sendIds.add(send.id);
    if (one.op === "TYPE" && /type the message/.test(one.reason) && send) { batched++; return [one, { op: "CLICK", target_id: send.id, reason: "send the message" }]; }
    return [one];
  }) });
  await w.human.say(WA);
  assert.ok(batched >= 1, "the model sent a list that ends with Send");
  assert.equal(w.sent().length, 0, "nothing is sent before Yes");
  assert.equal((await lastRun(w))?.status, "ready_to_submit", "the run waits at the Send question");
  // The SERVER holds the gate (D-cc2): no CLICK on Send was even sent to the extension before the owner's Yes, so this
  // does not lean on the extension's own refusal.
  assert.ok(sendIds.size > 0, "the model saw the Send button");
  assert.deepEqual(dos(w).filter((a) => a.op === "CLICK" && a.target_id !== undefined && sendIds.has(a.target_id)), [], "no click on Send left the server before Yes");
});

/** The explorer's answers, recorded: what the model itself named (target ids per op), so a code act is told apart. */
function recording(base: (req: Parameters<ReturnType<typeof siteScript>>[0]) => ExploreAnswer, named: ExploreAnswer[]) {
  return (req: Parameters<typeof base>[0]) => { const a = base(req); named.push(a); return a; };
}
const ytSite = () => siteScript({ wa: whatsappScript(), yt: youtubeScript(), lite: liteScript() });

scenario("ladder-elsewhere-saves-dead-button", { world: { yt: { deadSearch: 1, enterIgnored: true } } }, async (w) => {
  // The first Search button does nothing and the page ignores Enter. The model only ever presses the first Search
  // button; ONLY the code's ladder gets past it: the other way (type + Enter again), then the same label elsewhere.
  const named: ExploreAnswer[] = [];
  w.model.use({ explore_act: recording(ytSite(), named) });
  await ytOrder(w, YT);
  assert.equal(stuckFrames(w), 0, "no human step");
  assert.match(watching(w), /^Now playing husn/i, "the run reached the video");
  const modelTargets = new Set(named.filter((a) => a.op === "CLICK").map((a) => a.target_id));
  const modelTypes = named.filter((a) => a.op === "TYPE").length;
  const sent = dos(w);
  assert.ok(sent.filter((a) => a.op === "TYPE" && a.submit === true).length > modelTypes, "code typed the search again with Enter (the other way), not the model");
  assert.ok(sent.some((a) => a.op === "CLICK" && a.target_id !== undefined && !modelTargets.has(a.target_id)), "code pressed the same button elsewhere, an id the model never named");
});

scenario("ladder-reask-gets-full-table-and-failure-note", { world: { yt: { deadSearch: 2, enterIgnored: true, crowd: 120 } } }, async (w) => {
  // All three Search buttons are dead; the link to the results is the last element of a long page (past the trimmed
  // table). Code runs the other way and both other buttons, then re-asks the model with the FULL table and the failure
  // note; only then is the link visible. A rung that fails is not a model try (3 tries would have stopped the run).
  const named: ExploreAnswer[] = [];
  const base = ytSite();
  w.model.use({ explore_act: (req: Parameters<typeof base>[0]) => {
    const v = viewOf(req);
    const link = v.rows.find((r) => r.role === "link" && r.label === "Browse all results");
    const a: ExploreAnswer = link && v.url === "/" ? { op: "CLICK", target_id: link.id, reason: "open the results" } : base(req);
    named.push(a);
    return a;
  } });
  await ytOrder(w, YT);
  assert.equal(stuckFrames(w), 0, "no human step");
  assert.match(watching(w), /^Now playing/i, "the run reached the video");
  const calls = explorerCalls(w).filter((r) => viewOf(r).url === "/");
  const sees = calls.map((r) => viewOf(r).rows.some((x) => x.label === "Browse all results"));
  assert.ok(sees.includes(false), "the normal table was trimmed: the last link is not in it");
  const reask = calls.find((r, i) => sees[i]);
  assert.ok(reask, "the re-ask saw the last link: the table was the full one");
  assert.match(reask!.msgs.at(-1)!, /Code already pressed it another way/, "the re-ask carries the failure note");
  assert.ok(dos(w).filter((a) => a.op === "CLICK").length >= 4, "the model's two presses and both other buttons ran");
});

scenario("stuck-on-several-starts-with-rows-goes-to-the-user", { world: { wa: { contacts: ["Amma", "Ramesh", "Ramya", "Ravi"] } }, invariants: false }, async (w) => {
  // "Ram" matches Ramesh and Ramya (two rows tagged only [starts with session.contact]): the model says STUCK. Code does
  // NOT send it back with "pick the first": even a model that obeys that note would open Ramesh's chat. The user picks.
  const wa = whatsappScript();
  w.model.use({ explore_act: (req: Parameters<ReturnType<typeof siteScript>>[0]) => {
    const v = viewOf(req);
    const a = wa(v);
    const row = v.rows.find((r) => /\[starts with session\./.test(r.line) && r.role === "button");
    return a.op === "STUCK" && /FIRST visible/.test(v.lastError) && row ? { op: "CLICK", target_id: row.id, reason: "first result" } : a;
  } });
  await w.human.say("message ram saying hi on whatsapp");
  assert.deepEqual(w.ext.acts.filter((a) => a.op === "CLICK" && /^Ram/.test(a.label ?? "")), [], "no chat of Ram... was opened");
  assert.equal(w.sent().length, 0, "nothing was sent");
  assert.equal(stuckFrames(w), 1, "the user picks");
  assert.ok(!explorerCalls(w).some((r) => /FIRST visible/.test(viewOf(r).lastError)), "the model was not told to pick the first");
});

scenario("click-on-search-box-is-a-normal-click", { world: { yt: { suggestOnClick: true } } }, async (w) => {
  // The model clicks the search box first (rule 15) and in the same answer types the search. The click opens the
  // suggestion list: that is a normal click that worked, not "the search has not run". Only the search BUTTON needs
  // result evidence. The list [CLICK box, TYPE] is not dropped: one model call on the start page.
  w.model.use({ explore_act: listPolicy((v, one) => {
    const box = v.rows.find((r) => r.role === "textbox" && /^search/i.test(r.label ?? ""));
    return one.op === "TYPE" && box && !v.done.some((d) => /open the search box/.test(d)) ? [{ op: "CLICK", target_id: box.id, reason: "open the search box" }, one] : [one];
  }) });
  await ytOrder(w, YT);
  const onHome = explorerCalls(w).filter((r) => viewOf(r).url === "/").length;
  assert.equal(onHome, 1, "one model call on the start page: the batch was kept");
  assert.ok(w.ext.acts.some((a) => a.op === "CLICK" && a.label === "Search"), "the search box was clicked");
  assert.ok(!explorerCalls(w).some((r) => /search has not run/.test(viewOf(r).lastError)), "the click was not judged as a search that did not run");
  assert.match(watching(w), /^Now playing husn/i);
  assert.equal(stuckFrames(w), 0);
});

scenario("replay-presses-enter-of-the-saved-search", {}, async (w) => {
  // The saved skill has NO Search click (training searched with Enter): the step carries `submit`, and the replay
  // sends it, so the search runs by Enter.
  await ytOrder(w, YT, { save: "play a song" });
  const sub = await savedSubagent(w);
  const before = { dos: dos(w).length };
  await runSkill(w, sub.id, "play kesariya on youtube");
  const replay = dos(w).slice(before.dos);
  assert.ok(replay.some((a) => a.op === "TYPE" && a.submit === true), "the replay's TYPE of the search carries submit");
  assert.equal(replay.filter((a) => a.op === "CLICK" && (a as { label?: string }).label === "Search").length, 0, "no Search click in the replay: Enter did it");
  assert.match(watching(w), /^Now playing kesariya/i);
});
