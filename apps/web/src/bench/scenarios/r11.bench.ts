/**
 * Live run 10 (16 Dec 2026, build 3bbec70), items of r11, replayed with a scripted model.
 * - wiki-open-l4 "charminar ka page kholo" (false done): the router's model read the user's saved YouTube skill ("T-Series
 *   channel page") and reworded the order as "Open the Charminar channel page" (+ YouTube as its start page). The site
 *   resolver then read those words and opened YouTube; the run said done on "Charminar Shopping" with no Wikipedia tab.
 *   Now the start site is read from the user's OWN words; a site the router adds is dropped unless the order names it.
 * - weather-hyderabad (stuck 90 s, status running): after the step that opened the city's Today page, the look the server asked
 *   came back `snapshot_failed` (weather.com's ads kept the tab loading past the extension's 15 s wait). The server held the
 *   page from the step before, dropped that reply and never asked again. Now it looks again twice, then goes on with the page.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { rules } from "@orchesh/db";
import { setQualityFirst, setStepCalls } from "@/lib/policy";
import { lastRun, ytOrder } from "../harness/flows";
import { intentReply } from "../harness/brain-policy";
import { viewOf } from "../harness/explorer-policy";
import { tagOf, type ModelRequest } from "../harness/model";
import { scenario } from "../harness/scenario";

const WIKI = "wiki.test";
const YT = "youtube.test";
const ARTICLE = `<!doctype html><html><head><title>Charminar - Wikipedia</title></head><body><main><h1>Charminar</h1>
<p>The Charminar is a monument and mosque in Hyderabad, built in 1591.</p><a href="/wiki/Hyderabad">Hyderabad</a></main></body></html>`;
const CHANNEL = `<!doctype html><html><head><title>Charminar Shopping - YouTube</title></head><body><main><h1>Charminar Shopping</h1>
<button>Subscribe</button></main></body></html>`;

scenario("r11:router-words-never-pick-the-site-wiki-open-l4", {
  invariants: { skip: ["I6"] },
  world: {
    model: {
      // The live router: it took "channel" (and YouTube) from the user's saved skill list, not from the order.
      show_card: () => ({ t: "teach", v: 1, data: { taskText: "Open the Charminar channel page", startUrl: `https://${YT}/` } }),
      // The live site resolver: words with "channel" are YouTube's; the user's own words are the Wikipedia article.
      order_site: (req: ModelRequest) => {
        const order = tagOf(req.text, "order").toLowerCase();
        return /channel/.test(order)
          ? { candidates: [{ name: "YouTube", url: `https://${YT}/`, why: "channel pages are on YouTube", confidence: "high" }] }
          : { candidates: [{ name: "Wikipedia", url: `https://${WIKI}/wiki/Charminar`, why: "the article on the monument", confidence: "high" }] };
      },
      explore_act: (req: ModelRequest) => {
        const v = viewOf(req);
        return v.noPage ? { op: "STUCK", reason: "no page" } : { op: "DONE", reason: "the page is open" };
      },
    },
    brainWords: (msg: string, _s: string, req: ModelRequest) => (msg.startsWith("charminar ka page") ? intentReply(req, { intent: "new_order", order: msg }, { steps: ["Open the Charminar page"] }) : null),
  },
}, async (w) => {
  w.browser.serve(WIKI, () => ({ html: ARTICLE }));
  w.browser.serve(YT, () => ({ html: CHANNEL }));
  for (const domain of [WIKI, YT]) {
    await w.db.owner.insert(rules).values({ userId: w.user.id, domain, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() }).onConflictDoNothing();
  }
  await w.human.say("charminar ka page kholo");
  await w.idle();
  const run = (await lastRun(w))!;
  const said = JSON.stringify((await w.human.cards()).map((c) => [c.t, c.data]));
  const start = run.loopState?.training?.startUrl ?? "";
  assert.ok(start.includes(WIKI), `the run starts on the site of the user's own words (${start}): ${said}`);
  assert.ok(!start.includes(YT), "never the site the router's words added");
  assert.ok(!said.includes(`Opening YouTube (${YT})`), "no 'Opening YouTube' line");
  const site = w.model.log.filter((r) => r.tool === "order_site");
  assert.ok(site.length >= 1 && site.every((r) => tagOf(r.text, "order") === "charminar ka page kholo"), "the resolver read the user's own words");
});

// The live failure: every screenshot look of the run (the end-of-task look here) answers snapshot_failed. Before the fix the
// reply was dropped and the run sat on "running" with no word; now: two looks again, then Done is decided on the page it holds.
scenario("r11:failed-look-on-a-known-page-goes-on-weather-hyderabad", {
  before: () => { setQualityFirst(true); setStepCalls("one"); },
}, async (w) => {
  w.ext.shotMode = "ok";
  w.ext.failLook = ({ shot }) => shot;
  await ytOrder(w, "play husn song on youtube");
  const run = await lastRun(w);
  assert.ok(w.ext.failedLooks >= 3, `the look failed, and was asked again twice (${w.ext.failedLooks})`);
  assert.equal(run?.status, "done", "the run went on with the page it held and ended");
});

// One failed look, then the page answers: the run looks again once and goes on as usual (the screenshot look included).
scenario("r11:failed-look-asked-again-once", {
  before: () => { setQualityFirst(true); setStepCalls("one"); },
}, async (w) => {
  w.ext.shotMode = "ok";
  w.ext.failLook = ({ shot, n }) => shot && n < 1;
  await ytOrder(w, "play husn song on youtube");
  assert.equal(w.ext.failedLooks, 1);
  assert.ok(w.ext.shotsSent.length >= 1, "the look asked again came back with its screenshot");
  assert.equal((await lastRun(w))?.status, "done");
});
