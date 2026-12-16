/**
 * Live run 12 (16 Dec 2026, build 7ba7363 + sub12), items of r13, replayed with a scripted model.
 * - httpbin-submit-l1 (fail, no run): the order "Open https://httpbin.org/forms/post, fill ... then press 'Submit order'" came after
 *   a saved "Pizza order entry" skill (fills the form, no Submit). route_skill picked no skill; the orchestrator's model answered
 *   with a `text` card that only talked about that skill ("... would be a new step added at the end"), and nothing started.
 *   Now a text card for an order to do work (it names a site, or route_skill read a work action) is a learning start.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { rules } from "@orchesh/db";
import { lastRun } from "../harness/flows";
import { intentReply } from "../harness/brain-policy";
import { viewOf } from "../harness/explorer-policy";
import { scenario } from "../harness/scenario";

const HB = "httpbin.test";
const FORM = `<!doctype html><html><head><title>httpbin</title></head><body><form method="post" action="/post">
<p><label>Customer name: <input name="custname"></label></p>
<fieldset><legend>Pizza Size</legend><label><input type="radio" name="size" value="medium"> Medium</label></fieldset>
<fieldset><legend>Pizza Toppings</legend><label><input type="checkbox" name="topping" value="bacon"> Bacon</label></fieldset>
<p><button>Submit order</button></p></form></body></html>`;
const ORDER = `Open https://${HB}/forms/post, fill Customer name 'Test User', pick size Medium and topping Bacon, then press 'Submit order'.`;
// Live words, but "helper" where the live text named a sub-agent (no-subagent-word.test.ts scans every string).
const TALK = "The \"Pizza order entry\" helper fills this form but doesn't submit it. Pressing 'Submit order' would be a new step added at the end.";

scenario("r12:router-talk-for-a-work-order-starts-learning-httpbin-submit-l1", {
  invariants: { skip: ["I6"] },
  world: {
    model: {
      // The live route_skill: the order's site and a form action, no skill picked (the saved one fills without Submit).
      route_skill: () => ({ skill_id: "none", site: HB, order_action: "fill_form", skill_action: "other", fit: "unrelated", confidence: "high" }),
      // The live orchestrator: a text card about the saved skill instead of a learning start.
      show_card: () => ({ t: "text", v: 1, data: { markdown: TALK } }),
      explore_act: (req) => (viewOf(req).noPage ? { op: "STUCK", reason: "no page" } : { op: "DONE", reason: "the form page is open" }),
    },
    brainWords: (msg, _s, req) => (msg.startsWith("Open https://") ? intentReply(req, { intent: "new_order", order: msg }) : null),
  },
}, async (w) => {
  w.browser.serve(HB, () => ({ html: FORM }));
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: HB, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() }).onConflictDoNothing();
  await w.human.say(ORDER);
  await w.idle();
  const said = JSON.stringify((await w.human.cards()).map((c) => [c.t, c.data]));
  assert.ok(!said.includes("would be a new step"), `the router's talk is never the answer: ${said}`);
  const run = await lastRun(w);
  assert.ok(run, `a learning run started: ${said}`);
  assert.ok((run.loopState?.training?.startUrl ?? "").includes(HB), `on the order's own site (${run.loopState?.training?.startUrl})`);
});

// wiki-open-l3 "wiki charminar": Wikipedia's own search form (Main Page header). The search Enter navigates before the worker's
// reply gets out (the hook loses it as Chrome does); the worker's real act-reply rule says the act landed, so the search is a saved
// step and the DONE on the article is not refused for "no step was done yet" (the live run handed the owner a done step).
const WIKI = "wiki.test";
const MAIN = `<!doctype html><html><head><title>Wikipedia, the free encyclopedia</title></head><body>
<header><form action="/w/index.php" id="searchform" role="search"><input type="hidden" name="title" value="Special:Search">
<input class="cdx-text-input__input" type="search" name="search" placeholder="Search Wikipedia" aria-label="Search Wikipedia" autocomplete="off" id="searchInput">
<button class="cdx-button">Search</button></form></header>
<main><h1>Welcome to Wikipedia,</h1><p>the free encyclopedia that anyone can edit.</p></main></body></html>`;
const CHARMINAR = `<!doctype html><html><head><title>Charminar - Wikipedia</title></head><body>
<header><form action="/w/index.php" id="searchform" role="search"><input type="search" name="search" aria-label="Search Wikipedia"><button>Search</button></form></header>
<main><h1 id="firstHeading">Charminar</h1><p>The Charminar is a monument located in Hyderabad, Telangana, India. Constructed in 1591.</p></main></body></html>`;

scenario("r12:a-search-enter-that-navigates-before-the-reply-is-a-saved-step-wiki-open-l3", {
  invariants: { skip: ["I6"] },
  world: {
    model: {
      order_site: () => ({ candidates: [{ name: "Wikipedia", url: `https://${WIKI}/wiki/Main_Page`, why: "the encyclopedia", confidence: "high" }] }),
      explore_act: (req) => {
        const v = viewOf(req);
        if (v.noPage) return { op: "STUCK", reason: "no page" };
        if (v.url.startsWith("/wiki/Charminar")) return { op: "DONE", reason: "article already open" };
        const box = v.rows.find((r) => /search/i.test(r.label ?? "") && /textbox|searchbox|combobox/.test(r.role));
        const name = [...v.values.keys()][0];
        if (!box || !name) return { op: "STUCK", reason: "no search box" };
        return { op: "TYPE", target_id: box.id, value: name, reason: "Search the topic", plan_step: 2 };
      },
    },
    brainWords: (msg, _s, req) => (msg === "wiki charminar" ? intentReply(req, { intent: "new_order", order: msg }, { steps: ["Open Wikipedia", "Search the topic", "Open the article"] }) : null),
  },
}, async (w) => {
  w.browser.serve(WIKI, (req) => (req.url.pathname === "/w/index.php" ? { go: `https://${WIKI}/wiki/Charminar` } : { html: req.url.pathname === "/wiki/Charminar" ? CHARMINAR : MAIN }));
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: WIKI, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() }).onConflictDoNothing();
  w.ext.replyLostOnLeave = true;
  await w.human.say("wiki charminar");
  await w.idle();
  const run = await lastRun(w);
  const said = JSON.stringify((await w.human.cards()).map((c) => [c.t, c.data]));
  assert.ok(w.ext.lostReplies >= 1, "the search's reply was lost as in the live run");
  assert.ok(!said.includes("I could not do"), `no hand-over of a done step: ${said}`);
  assert.equal(run?.status, "done", `the run ends done on the article: ${said}`);
});
