/**
 * Live run 10 (16 Dec 2026, build 3bbec70), items of r11, replayed with a scripted model.
 * - wiki-open-l4 "charminar ka page kholo" (false done): the router's model read the user's saved YouTube skill ("T-Series
 *   channel page") and reworded the order as "Open the Charminar channel page" (+ YouTube as its start page). The site
 *   resolver then read those words and opened YouTube; the run said done on "Charminar Shopping" with no Wikipedia tab.
 *   Now the start site is read from the user's OWN words; a site the router adds is dropped unless the order names it.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { rules } from "@orchesh/db";
import { lastRun } from "../harness/flows";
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
