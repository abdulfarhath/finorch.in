/**
 * loop 9.4 (SPEC-2 §2): no agent choice in the chat. The router never emits `agent_suggest`, `agent_create` or
 * `subagent_pick`: a saved subagent that fits runs at once, otherwise it is a learning start (or the AI's other card).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiPick, keywordPick, learnFromOrder, REMOVED_KINDS, siteInOwnWords, talkedInsteadOfWork, withOrderTags, type RouteCatalog, type RoutePick, cutWords } from "./route-pick";

const A1 = "11111111-1111-4111-8111-111111111111";
const S1 = "33333333-3333-4333-8333-333333333333";
const S2 = "44444444-4444-4444-8444-444444444444";
const S3 = "55555555-5555-4555-8555-555555555555";

const cat: RouteCatalog = {
  agents: [{ id: A1, name: "gst", keywords: ["gst"] }],
  subagents: [
    { id: S1, agentId: A1, name: "LUT filing", keywords: ["lut"], examples: ["file lut for this year"] },
    { id: S2, agentId: A1, name: "Company registration", keywords: ["company registration"], examples: [] },
    { id: S3, agentId: A1, name: "GSTR-1 return", keywords: ["gstr 1", "gst return"], examples: [] },
  ],
  versions: new Map([[S1, 2], [S3, 1]]), // S2 has no signed skill yet
};

const removed = new Set<string>(REMOVED_KINDS);
const kindOf = (p: RoutePick | null) => (!p ? "none" : "card" in p ? p.card.t : "learn" in p ? "learn" : "run");

test("keyword route: a signed subagent runs, an unsigned one learns, never a removed kind", () => {
  const orders = [
    "file lut for this year", "company registration for abc traders", "gst return for march", "gst", "lut gst return",
    "something unrelated", "", "gst registration gst return lut",
  ];
  for (const o of orders) assert.ok(!removed.has(kindOf(keywordPick(cat, o))), `order "${o}" gave ${kindOf(keywordPick(cat, o))}`);
  const lut = keywordPick(cat, "file lut for this year");
  assert.deepEqual(lut, { run: { subagentId: S1, agentId: A1 } });
  assert.equal(kindOf(keywordPick(cat, "company registration for abc traders")), "learn");
});

test("AI route: each removed kind the model may still pick becomes a run or a learning start", () => {
  const ai = [
    { t: "agent_suggest", v: 1, data: { agentId: A1, subagentId: S1, taskText: "lut", confidence: 0.9 } },
    { t: "agent_suggest", v: 1, data: { agentId: A1, subagentId: S2, taskText: "reg", confidence: 0.9 } },
    { t: "subagent_pick", v: 1, data: { taskText: "gst", options: [{ subagentId: S2, why: "x" }, { subagentId: S3, why: "y" }], allowTeachNew: true } },
    { t: "subagent_pick", v: 1, data: { taskText: "gst", options: [{ subagentId: S2, why: "x" }], allowTeachNew: true } },
    { t: "agent_create", v: 1, data: { taskText: "pf", suggestedName: "hr", description: "x" } },
  ] as const;
  const out = ai.map((c) => aiPick(cat, c, "order", null));
  for (const p of out) assert.ok(!removed.has(kindOf(p)), `gave ${kindOf(p)}`);
  assert.deepEqual(out.map(kindOf), ["run", "learn", "run", "learn", "learn"]);
  assert.deepEqual(out[2], { run: { subagentId: S3, agentId: A1 } });
  assert.equal(kindOf(aiPick(cat, { t: "text", v: 1, data: { markdown: "hi" } }, "order")), "text");
});

test("loop 9.5: an order with no saved subagent is a learning start, never a teach card", () => {
  const orders = ["company registration for abc traders", "gst registration", "lut gst return"];
  for (const o of orders) assert.notEqual(kindOf(keywordPick(cat, o)), "teach", o);
  assert.deepEqual(keywordPick(cat, "company registration for abc traders"),
    { learn: { taskText: "company registration for abc traders", agentId: A1 } });
  const t = aiPick(cat, { t: "teach", v: 1, data: { taskText: "pay pf", agentId: A1, startUrl: "https://example.com/" } }, "pay pf on example.com");
  assert.deepEqual(t, { learn: { taskText: "pay pf", agentId: A1, startUrl: "https://example.com/" } });
  const unknownAgent = aiPick(cat, { t: "teach", v: 1, data: { taskText: "pay pf", agentId: S1 } }, "order");
  assert.deepEqual(unknownAgent, { learn: { taskText: "pay pf" } });
});

test("M5 D4: an AI text card never carries the code-only \"I know this one\" buttons", () => {
  const card = { t: "text", v: 1, data: { markdown: "hi", known: { subagentId: "x", name: "n", taskText: "t" } } };
  const p = aiPick(cat, card, "hello") as { card: { data: Record<string, unknown> } };
  assert.ok("card" in p);
  assert.equal("known" in p.card.data, false);
  assert.equal(p.card.data.markdown, "hi");
});

test("M6 E4: an AI text card never carries the code-only other-chat buttons", () => {
  const card = { t: "text", v: 1, data: { markdown: "hi", otherChat: { runId: "x", taskText: "t" } } };
  const p = aiPick(cat, card, "hello") as { card: { data: Record<string, unknown> } };
  assert.equal("otherChat" in p.card.data, false);
  assert.equal(p.card.data.markdown, "hi");
});

test("M8 F3: an AI text card never carries the code-only \"Continue anyway?\" buttons", () => {
  const card = { t: "text", v: 1, data: { markdown: "hi", doneAsk: { runId: "x" } } };
  const p = aiPick(cat, card, "hello") as { card: { data: Record<string, unknown> } };
  assert.equal("doneAsk" in p.card.data, false);
});

// Live run 8 (demoqa-text-l3): the router's task words dropped the order's "[hidden email]"; the run then typed the
// PROFILE's email. Code puts every value tag of the order the words lost back after them (names and kinds only).
test("D-order8: the router's task words keep the order's value tags", () => {
  const order = "demoqa textbox Test User [hidden email] submit";
  const lost = aiPick(cat, { t: "teach", v: 1, data: { taskText: 'On DemoQA Text Box, fill Full Name "Test User" and the given email, then click Submit' } }, order) as { learn: { taskText: string } };
  assert.equal(lost.learn.taskText, 'On DemoQA Text Box, fill Full Name "Test User" and the given email, then click Submit (the order gives [hidden email])');
  const kept = aiPick(cat, { t: "teach", v: 1, data: { taskText: 'send "hi" to Asha Rao [session.email]' } }, "send hi to asha rao [session.email]") as { learn: { taskText: string } };
  assert.equal(kept.learn.taskText, 'send "hi" to Asha Rao [session.email]', "a tag the words keep is not repeated");
  assert.equal(withOrderTags("open the form", "fill [session.full_name] and [session.email] and [session.email]"), "open the form (the order gives [session.full_name], [session.email])");
  assert.equal(withOrderTags("pay pf", "pay pf"), "pay pf", "no tag, no change");
  // A long task is cut so the tags always fit.
  const long = withOrderTags("x".repeat(400), "a [hidden email] b");
  assert.ok(long.length <= 200 && long.endsWith("(the order gives [hidden email])"), long);
  // No value can ride along: only tag shapes are copied.
  assert.equal(withOrderTags("go", "to [hidden email] see a@b.in [session.x_y] [not a tag]"), "go (the order gives [hidden email], [session.x_y])");
});

test("live run 10 wiki-open-l4: a site the router adds is kept only when the user's own words name it", () => {
  // The router read the user's saved YouTube skill and reworded "charminar ka page kholo" as a channel page on YouTube.
  const own = "charminar ka page kholo";
  const yt = aiPick(cat, { t: "teach", v: 1, data: { taskText: "Open the Charminar channel page", startUrl: "https://www.youtube.com/" } }, own);
  assert.ok("learn" in yt);
  assert.equal(yt.learn.startUrl, undefined, "no site the order did not name");
  // A site the order names stays (by name label or address).
  const wiki = aiPick(cat, { t: "teach", v: 1, data: { taskText: "Open the Charminar article", startUrl: "https://en.wikipedia.org/" } }, "charminar wikipedia pe kholo");
  assert.ok("learn" in wiki && wiki.learn.startUrl === "https://en.wikipedia.org/");
  assert.equal(siteInOwnWords("https://www.youtube.com/", "open the t-series channel on youtube"), true);
  assert.equal(siteInOwnWords("https://github.com/", "see github.com/react/react stars"), true);
  assert.equal(siteInOwnWords("https://www.youtube.com/", own), false);
  assert.equal(siteInOwnWords("https://en.wikipedia.org/", "open the page in english"), false, "a language prefix or suffix is no site name");
  assert.equal(siteInOwnWords(undefined, own), false);
});

test("live run 12 httpbin-submit-l1: a router text card for an order to do work is a learning start, never the answer", () => {
  const text = { t: "text" };
  const order = "Open https://httpbin.org/forms/post, fill Customer name 'Test User', pick size Medium and topping Bacon, then press 'Submit order'.";
  assert.equal(talkedInsteadOfWork(text, order, { action: "fill_form", hosts: ["httpbin.org"] }), true);
  assert.equal(talkedInsteadOfWork(text, order, { action: undefined, hosts: ["httpbin.org"] }), true, "the route_skill call failed: the named site decides");
  assert.equal(talkedInsteadOfWork(text, "how many stars has github.com/facebook/react?", { action: "extract", hosts: ["github.com"] }), true);
  assert.equal(talkedInsteadOfWork(text, "play vande mataram on youtube", { action: "play", hosts: [] }), true);
  // A question about FINORCH itself keeps its text card.
  assert.equal(talkedInsteadOfWork(text, "what can you do?", { action: "other", hosts: [] }), false);
  assert.equal(talkedInsteadOfWork(text, "how do I save a subagent", { action: "other", hosts: [] }), false);
  assert.equal(talkedInsteadOfWork(text, "can you play songs?", { action: "play", hosts: [] }), false);
  // Other cards pass as they are (an error card says why nothing started).
  assert.equal(talkedInsteadOfWork({ t: "error" }, order, { action: "fill_form", hosts: ["httpbin.org"] }), false);
  const l = learnFromOrder(order, A1);
  assert.ok("learn" in l && l.learn.taskText.startsWith("Open https://httpbin.org/forms/post") && l.learn.agentId === A1 && !l.learn.startUrl);
});

// Live run 13 (msg-send-l1): the router's task words were the order cut at 200 characters ("... Send the message '…"); the run
// read its values from that goal and typed the cut mark as the message. A cut copy gives way to the order's own words.
test("live run 13: router words that are a cut copy of the order give way to the whole order", () => {
  const order = "Open https://demoqa.com/text-box and use it like a messenger: the recipient goes in Full Name ('Asha Rao', email '[session.email]') and the message goes in the Current Address box. Send the message 'hi Asha, meeting at 5' by pressing Submit.";
  const cut = `${order.slice(0, 199)}…`;
  assert.equal(cutWords(cut, order), true, "a cut mark the order does not have");
  assert.equal(cutWords(order.slice(0, 200), order), true, "only the start of the order");
  assert.equal(cutWords("Fill the DemoQA text box and submit", order), false, "a real rewording stays");
  for (const taskText of [cut, order.slice(0, 200)]) {
    const p = aiPick(cat, { t: "teach", v: 1, data: { taskText } }, order) as { learn: { taskText: string } };
    assert.equal(p.learn.taskText, order, "the goal is the whole order");
    assert.match(p.learn.taskText, /'hi Asha, meeting at 5'/);
  }
  const own = learnFromOrder(order) as { learn: { taskText: string } };
  assert.equal(own.learn.taskText, order, "the learning start keeps the whole order (no 200 cut)");
});
