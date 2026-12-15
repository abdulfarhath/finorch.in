/**
 * Live run 7, level 1 (main 9ba4593), D-pop7b. weather-hyderabad: the forecast was on the page, but a floating video (and,
 * on other days, a cookie banner) covered part of it; the explorer stopped on "close pop-up" and the run asked the user:
 * "A pop-up blocks the page. Close it in the weather.com tab, then I go on." An ordinary pop-up is now closed by code with
 * its most private choice; a login pop-up stays the user's.
 *
 * Rows:
 *   pop7:cookie-banner-rejected-and-video-closed-by-code   the OneTrust banner is rejected before the AI reads the page, the
 *                                                          sticky video is closed when the explorer stops on it, the run is
 *                                                          done; Accept is never pressed, no step of the skill is a pop-up press.
 *   pop7:login-pop-up-stays-the-users                      a sign-in dialog with a password box: code presses nothing in it.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { rules } from "@orchesh/db";
import { lastRun } from "../harness/flows";
import { intentReply } from "../harness/brain-policy";
import { viewOf, type ExploreAnswer, type ExplorerView } from "../harness/explorer-policy";
import type { ModelRequest } from "../harness/model";
import { scenario, type ScenarioOptions } from "../harness/scenario";
import type { World } from "../harness/world";

const HOST = "weather.test";
const ORDER = `find today's weather in Hyderabad on ${HOST} and tell me the temperature`;

/** The 10-day page as the live screenshots show it, with weather.com's OneTrust banner and its sticky video player. */
const FORECAST = (o: { login?: boolean } = {}) => `<!doctype html><html><head><title>Hyderabad 10-Day Weather</title></head><body>
<nav><a href="/today">Today</a><a href="/10day">10 Day</a><button>Settings</button><button>Sign in</button></nav>
<main><h1>Hyderabad Daily Forecast</h1><h2>Today</h2><table><tr><th>Day</th><th>Temperature</th></tr><tr><td>Today</td><td>84°</td></tr></table></main>
<div id="onetrust-banner-sdk" role="region" aria-label="Cookie banner"><h2>We Care About Your Privacy</h2>
<div>We and our partners use cookies to store and access personal data on your device.</div>
<div id="onetrust-button-group"><button id="onetrust-pc-btn-handler">Manage Preferences</button>
<button id="reject" onclick="window.__fixture.log('consent', { choice: 'reject' }); document.getElementById('onetrust-banner-sdk').remove()">Reject All</button>
<button id="accept" onclick="window.__fixture.log('consent', { choice: 'accept' }); document.getElementById('onetrust-banner-sdk').remove()">Accept All Cookies</button></div></div>
<div id="sticky" class="StickyVideo"><button aria-label="Close video player" onclick="window.__fixture.log('video', { closed: true }); document.getElementById('sticky').remove()"><svg></svg></button><video></video></div>
${o.login ? `<div id="login" role="dialog" aria-modal="true"><h2>Sign in to your account</h2><input type="email" aria-label="Email"><input type="password" aria-label="Password">
<button onclick="window.__fixture.log('login', {})">Sign in</button><button aria-label="Close" onclick="window.__fixture.log('login-closed', {}); document.getElementById('login').remove()">×</button></div>` : ""}
</body></html>`;

/** As the live model did: it stops on any pop-up it sees ("close pop-up"); with none left it reads the page and is done. */
const weatherScript = (v: ExplorerView): ExploreAnswer => {
  if (v.noPage) return { op: "OPEN", url: `https://${HOST}/today`, reason: "open the forecast" };
  // A link's words are page text the value-blind table shows as a shape only: "10 Day" is the one with digits.
  const tenDay = v.rows.find((r) => r.role === "link" && /digits=yes/.test(r.line));
  if (!v.done.length && tenDay) return { op: "CLICK", target_id: tenDay.id, reason: "open the 10 day forecast" };
  const popup = v.rows.some((r) => r.role === "button" && /^(close video player|reject all|accept all cookies|close|×)$/i.test(r.label ?? ""));
  if (popup) return { op: "STUCK", reason: "close pop-up" };
  return { op: "DONE", reason: "the temperature is shown" };
};

const ROW: ScenarioOptions = {
  invariants: { skip: ["I6"] },
  world: {
    model: { order_site: () => ({ sites: [{ name: HOST, url: `https://${HOST}/today`, sure: true }] }), explore_act: (req: ModelRequest) => weatherScript(viewOf(req)) },
    brainWords: (msg: string, _s: string, req: ModelRequest) => (msg === ORDER ? intentReply(req, { intent: "new_order", order: msg }, { steps: ["Open the forecast", "Read the temperature"] }) : null),
  },
};

async function allowHost(w: World): Promise<void> {
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: HOST, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() }).onConflictDoNothing();
}

scenario("pop7:cookie-banner-rejected-and-video-closed-by-code", ROW, async (w) => {
  w.browser.serve(HOST, () => ({ html: FORECAST() }));
  await allowHost(w);
  await w.human.say(ORDER);
  await w.idle();
  const run = (await lastRun(w))!;
  const cards = await w.human.cards();
  const said = JSON.stringify(cards.map((c) => [c.t, c.data]));
  const consent = w.browser.events.filter((e) => e.kind === "consent").map((e) => e.data.choice);
  // The banner comes back on each page load (start page, then the 10-day page): each time its most private choice.
  assert.deepEqual(consent, ["reject", "reject"], `the banner got its most private choice on each page (${said})`);
  assert.equal(w.browser.events.filter((e) => e.kind === "video").length, 1, "code closed the floating video");
  assert.ok(!cards.some((c) => c.t === "your_turn"), `no "close it yourself" card: ${said}`);
  assert.equal(run.status, "done", `the run ends done (${run.status}): ${said}`);
  const steps = run.loopState.training?.steps ?? [];
  assert.ok(!steps.some((s) => /pop-up/i.test(s.intent)), `no pop-up press is a step of the skill: ${steps.map((s) => s.intent).join(" | ")}`);
  assert.ok(w.model.byTool("explore_act").some((r) => /Code closed a pop-up/.test(r.text)), "the explorer is told code closed it");
  assert.equal(w.model.byTool("explore_act").filter((r) => /several results fitting a list goal/.test(r.text)).length, 0, "a STUCK on a pop-up is no generic re-ask: code closes it at once");
});

scenario("pop7:login-pop-up-stays-the-users", ROW, async (w) => {
  w.browser.serve(HOST, () => ({ html: FORECAST({ login: true }) }));
  await allowHost(w);
  await w.human.say(ORDER);
  await w.idle();
  const run = (await lastRun(w))!;
  assert.equal(w.browser.events.filter((e) => e.kind === "login" || e.kind === "login-closed").length, 0, "nothing in the sign-in dialog was pressed");
  assert.ok(!w.browser.events.some((e) => e.kind === "consent" && e.data.choice === "accept"), "Accept never pressed");
  assert.notEqual(run.status, "done", "the run does not pass a sign-in dialog by itself");
});
