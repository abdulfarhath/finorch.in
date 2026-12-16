/**
 * Live run 4 (15 Dec, public test sites), three hand-overs that were no step of the user's:
 * 1. httpbin.org/forms/post (a pizza "order" form with no price): "Submit order" opened PAYMENT@s01 at every level.
 * 2. www.wikipedia.org -> en.wikipedia.org after the search ("The tab left the Wikipedia site") and github.com -> docs.github.com
 *    after the run's own click on a docs link ("Go back to github.com in the tab"): a subdomain of the run's site is the same
 *    site; and when the run's OWN act took the tab to another site, the run takes it back itself and goes on.
 * 3. YouTube's "Sign in to confirm you’re not a bot" ended in "Do the next step in the YouTube tab": the run now says plainly that
 *    the site blocks automated browsing and stops, with no try at the check.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { eq, rules, sql, withUser, workSessions, putTaskState } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { setQualityFirst, setStepCalls } from "@/lib/policy";
import { userSession } from "@/lib/orchestrator-chat";
import { startTrainingRun } from "@/lib/engine/api";
import { intentReply } from "../harness/brain-policy";
import { runById } from "../harness/flows";
import { q } from "../harness/checks";
import { leave } from "../harness/states";
import { viewOf, type ExploreAnswer, type ExplorerView } from "../harness/explorer-policy";
import { scenario, shippedStopList } from "../harness/scenario";
import type { World } from "../harness/world";

const ROW = { invariants: false as const };
const free = (w: World) => {
  shippedStopList();
  return w.db.owner.execute(sql`update users set settings = settings || ${JSON.stringify({ freeMode: true })}::jsonb where id = ${w.user.id}`);
};
const hostsOf = async (w: World) => w.db.owner.select({ d: rules.domain, v: rules.verdict }).from(rules).where(eq(rules.userId, w.user.id));
const yourTurns = async (w: World) => (await w.human.cards()).filter((c) => c.t === "your_turn").map((c) => c.data as { kind?: string; instructions?: string[] });
const gateKinds = async (w: World, runId: string) => (await q<{ kind: string }>(w, `select kind from gate_events where run_id = '${runId.replace(/[^0-9a-f-]/g, "")}'`)).map((r) => r.kind);
const tabHosts = (w: World) => w.browser.liveTabs().map((t) => (URL.canParse(t.url) ? new URL(t.url).host : t.url));

/** A training run on `host` (allowed), driven by the scripted explorer: the engine path of a chat start (away-redirect.bench). */
async function startOn(w: World, host: string, goal: string, path = "/"): Promise<string> {
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: host, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() });
  await w.human.newChat().catch(() => undefined);
  const chatId = w.human.chatId!;
  const url = `https://${host}${path}`;
  const runId = await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const session = await userSession(tx, w.user.id);
    if (session.chatId !== chatId) await tx.update(workSessions).set({ chatId }).where(eq(workSessions.id, session.id));
    const { runId } = await startTrainingRun(tx, { id: w.user.id }, { sessionId: session.id, chatId, goal, startUrl: url });
    await putTaskState(tx, { userId: w.user.id, chatId, runId, goal, site: host, status: "open" });
    return runId;
  }));
  await w.ext.start({ run_id: runId, mode: "training", title: goal, start_url: url } as never);
  await w.idle(5000).catch(() => undefined); // an away run polls every few seconds: never fully idle
  return runId;
}

const button = (v: ExplorerView, re: RegExp) => v.rows.find((r) => r.role === "button" && re.test(r.label ?? ""));
const link = (v: ExplorerView, re: RegExp) => v.rows.find((r) => r.role === "link" && re.test(r.label ?? ""));

// ── 1. The pizza order form is no payment page ─────────────────────────────────────────────────────────────────────────

const PIZZA = (extra = "") => `<!doctype html><html><head><title>httpbin pizza</title></head><body><form method="post" action="/post">
<p><label>Customer name: <input name="custname"></label></p><p><label>Telephone: <input type=tel name="custtel"></label></p>
<p><label>E-mail address: <input type=email name="custemail"></label></p>
<fieldset><legend>Pizza Size</legend><p><label><input type=radio name=size value=small> Small</label></p>
<p><label><input type=radio name=size value=medium> Medium</label></p><p><label><input type=radio name=size value=large> Large</label></p></fieldset>
<fieldset><legend>Pizza Toppings</legend><p><label><input type=checkbox name="topping" value="bacon"> Bacon</label></p>
<p><label><input type=checkbox name="topping" value="cheese"> Extra Cheese</label></p></fieldset>
<p><label>Preferred delivery time: <input type=time min="11:00" max="21:00" step="900" name="delivery"></label></p>
<p><label>Delivery instructions: <textarea name="comments"></textarea></label></p>${extra}
<p><button>Submit order</button></p></form></body></html>`;

/** Picks Medium and Bacon, then presses Submit order once, then DONE. */
const pizzaScript = (v: ExplorerView): ExploreAnswer => {
  if (v.noPage) return { op: "OPEN", url: "https://forms.test/forms/post", reason: "open the form" };
  const medium = v.rows.find((r) => r.role === "radio" && /^Medium$/.test(r.label ?? ""));
  if (medium && medium.state !== "checked" && !v.done.some((d) => /medium/i.test(d))) return { op: "CLICK", target_id: medium.id, reason: "pick size medium" };
  const bacon = v.rows.find((r) => r.role === "checkbox" && /^Bacon$/.test(r.label ?? ""));
  if (bacon && bacon.state !== "checked" && !v.done.some((d) => /bacon/i.test(d))) return { op: "CLICK", target_id: bacon.id, reason: "pick topping bacon" };
  const submit = button(v, /^Submit order$/);
  if (submit && !v.done.some((d) => /submit/i.test(d))) return { op: "CLICK", target_id: submit.id, reason: "submit the order form" };
  return { op: "DONE", reason: "the form is sent" };
};

scenario("run4:pizza-order-form-opens-no-payment-gate", ROW, async (w) => {
  await free(w);
  w.browser.serve("forms.test", ({ url }) => ({ html: url.pathname === "/post" ? "<!doctype html><title>post</title><h1>Posted</h1>" : PIZZA() }));
  w.model.use({ explore_act: (req) => pizzaScript(viewOf(req)) });
  const id = await startOn(w, "forms.test", "on httpbin forms/post pick medium, bacon and submit", "/forms/post");
  await w.idle(6000).catch(() => undefined);
  const kinds = await gateKinds(w, id);
  assert.ok(!kinds.includes("PAYMENT"), `no PAYMENT gate on a form with no price (gates: ${kinds})`);
  assert.ok(!(await yourTurns(w)).some((c) => c.kind === "PAYMENT"), "no 'you do the payment' card");
  // "Submit order" belongs to the Send / Submit ask now (its own rules decide when it is pressed), never to PAYMENT.
  const steps = (await runById(w, id))?.loopState.training?.steps ?? [];
  assert.ok(kinds.includes("SUBMIT") || steps.some((st) => st.gate === "SUBMIT"), `the Submit ask owns Submit order (gates ${kinds}, steps ${JSON.stringify(steps).slice(0, 300)})`);
  await leave(w, (await runById(w, id)) as never);
});

scenario("run4:order-form-with-a-price-still-stops-for-payment", ROW, async (w) => {
  await free(w);
  w.browser.serve("forms.test", ({ url }) => ({ html: url.pathname === "/post" ? "<!doctype html><title>post</title><h1>Posted</h1>" : PIZZA("<h2>Order total: ₹499</h2>") }));
  w.model.use({ explore_act: (req) => pizzaScript(viewOf(req)) });
  const id = await startOn(w, "forms.test", "on httpbin forms/post pick medium, bacon and submit", "/forms/post");
  await w.idle(6000).catch(() => undefined);
  assert.ok((await gateKinds(w, id)).includes("PAYMENT"), "a price beside Submit order: the PAYMENT gate opens, the user pays");
  assert.ok(!w.ext.acts.some((a) => a.runId === id && a.op === "CLICK" && /Submit order/.test(a.label ?? "") && a.reply === "ok"), "code never pressed Submit order");
  assert.ok(!w.browser.liveTabs().some((t) => URL.canParse(t.url) && new URL(t.url).pathname === "/post"), "the order was not sent");
  await leave(w, (await runById(w, id)) as never);
});

// ── 2. Same site across subdomains; the run's own link off the site ────────────────────────────────────────────────────

const PORTAL = `<!doctype html><html><head><title>Wikipedia</title></head><body><h1>Wikipedia</h1>
<a href="https://en.wikipedia.test/wiki/Charminar" aria-label="Charminar">Charminar</a></body></html>`;
const ARTICLE = `<!doctype html><html><head><title>Charminar</title></head><body><h1>Charminar</h1>
<button onclick="window.__fixture.log('read', {}); document.body.innerHTML = '<main><h1>Charminar</h1><h2>History</h2></main>'">Read more</button></body></html>`;

scenario("run4:subdomain-of-the-run-site-is-the-same-site", ROW, async (w) => {
  await free(w);
  w.browser.serve("www.wikipedia.test", () => ({ html: PORTAL }));
  w.browser.serve("en.wikipedia.test", () => ({ html: ARTICLE }));
  w.model.use({ explore_act: (req) => {
    const v = viewOf(req);
    if (v.noPage) return { op: "OPEN", url: "https://www.wikipedia.test/", reason: "open the portal" };
    const a = link(v, /^Charminar$/);
    if (a) return { op: "CLICK", target_id: a.id, reason: "open the Charminar article" };
    const more = button(v, /^Read more$/);
    if (more && !v.done.some((d) => /read/i.test(d))) return { op: "CLICK", target_id: more.id, reason: "read the article" };
    return { op: "DONE", reason: "the article is open" };
  } });
  const id = await startOn(w, "www.wikipedia.test", "search charminar on wikipedia and open the article");
  await w.idle(6000).catch(() => undefined);
  const run = await runById(w, id);
  assert.deepEqual(await yourTurns(w), [], `no 'the tab left the Wikipedia site' card (phase ${run?.loopState.training?.phase})`);
  assert.notEqual(run?.loopState.training?.phase, "away", "the run is not away");
  assert.ok(run?.loopState.training?.domains.includes("en.wikipedia.test"), "en.wikipedia.test is the run's site too");
  assert.equal(w.browser.events.filter((e) => e.kind === "read").length, 1, "the run went on working on the article");
  await leave(w, run as never);
});

const SHOP = (to: string) => `<!doctype html><html><head><title>Repo</title></head><body><h1>expressjs/express</h1>
<a href="https://${to}/en/search-syntax" aria-label="Search syntax">Search syntax</a><button onclick="window.__fixture.log('file', {}); document.body.innerHTML = '<main><h1>package.json</h1></main>'">package.json</button></body></html>`;
const OUTSIDE = `<!doctype html><html><head><title>Docs</title></head><body><h1>Understanding search syntax</h1></body></html>`;

/** Clicks the outside link once (the run's own act leaves the site), then the file button, then DONE. */
const offsiteScript = (start: string) => {
  let left = false;
  return (v: ExplorerView): ExploreAnswer => {
  if (v.noPage) return { op: "OPEN", url: `https://${start}/`, reason: "open the repo" };
  const out = link(v, /^Search syntax$/);
  if (out && !left) { left = true; return { op: "CLICK", target_id: out.id, reason: "read the search help" }; }
  const file = button(v, /^package\.json$/);
  if (file && !v.done.some((d) => /package/i.test(d))) return { op: "CLICK", target_id: file.id, reason: "open package.json" };
  return { op: "DONE", reason: "package.json is open" };
  };
};

scenario("run4:own-link-to-another-site-goes-back-by-itself", ROW, async (w) => {
  await free(w);
  w.browser.serve("code.test", () => ({ html: SHOP("docs.other.test") }));
  w.browser.serve("docs.other.test", () => ({ html: OUTSIDE }));
  { const go = offsiteScript("code.test"); w.model.use({ explore_act: (req) => go(viewOf(req)) }); }
  const id = await startOn(w, "code.test", "on code.test open package.json of express");
  await w.idle(6000).catch(() => undefined);
  const run = await runById(w, id);
  assert.deepEqual(await yourTurns(w), [], `no 'go back to the site' card for the run's own click (phase ${run?.loopState.training?.phase})`);
  assert.equal(w.ext.backOpens, 1, "the run took its own tab back (OPEN back)");
  assert.deepEqual(tabHosts(w), ["code.test"], "one tab, back on the run's site (no second tab)");
  assert.equal(w.browser.events.filter((e) => e.kind === "file").length, 1, "the run went on and did the task");
  assert.ok(!(await hostsOf(w)).some((r) => r.d === "docs.other.test"), "no rule for the outside site");
  assert.ok(w.model.log.some((r) => r.tool === "explore_act" && /Do not follow that link again/.test(r.text)), "the explorer was told why it is back");
  await leave(w, run as never);
});

scenario("run4:shared-suffix-is-another-site", ROW, async (w) => {
  await free(w);
  w.browser.serve("alice.github.io", () => ({ html: SHOP("bob.github.io") }));
  w.browser.serve("bob.github.io", () => ({ html: OUTSIDE }));
  { const go = offsiteScript("alice.github.io"); w.model.use({ explore_act: (req) => go(viewOf(req)) }); }
  const id = await startOn(w, "alice.github.io", "on alice.github.io open package.json");
  await w.idle(6000).catch(() => undefined);
  const run = await runById(w, id);
  assert.ok(!run?.loopState.training?.domains.includes("bob.github.io"), "bob.github.io is another site (github.io is a shared suffix)");
  assert.ok(!(await hostsOf(w)).some((r) => r.d === "bob.github.io"), "no rule for it");
  assert.equal(w.ext.backOpens, 1, "the run's own click: it went back by itself");
  assert.deepEqual(tabHosts(w), ["alice.github.io"]);
  await leave(w, run as never);
});

scenario("run4:own-link-to-a-sign-in-host-still-waits-for-the-user", ROW, async (w) => {
  await free(w);
  w.browser.serve("code.test", () => ({ html: SHOP("login.other.test") }));
  w.browser.serve("login.other.test", () => ({ html: OUTSIDE.replace("Understanding search syntax", "Sign in") }));
  { const go = offsiteScript("code.test"); w.model.use({ explore_act: (req) => go(viewOf(req)) }); }
  const id = await startOn(w, "code.test", "on code.test open package.json of express");
  const run = await runById(w, id);
  assert.equal(run?.loopState.training?.phase, "away", "a sign-in page is the user's: the away wait stays");
  assert.equal(w.ext.backOpens, 0, "never taken back from a sign-in page");
  assert.ok((await yourTurns(w)).length > 0, "the your-turn card says what to do");
  await leave(w, run as never);
});

// Live runs 5 and 6 (gh-file, every level): the blob page was open, yet every DONE was refused ("the page shows 1 error")
// and the run handed the user "package file is open" after 3 tries. GitHub's React pages keep an EMPTY role="alert"
// announcer (&nbsp;), which the page reader took for an error. Here the same announcer sits on both pages.
const ANNOUNCER = `<div class="sr-only" id="screenReaderAnnouncementDiv" role="alert" aria-live="assertive">&nbsp;</div>`;
const BLOB = `${ANNOUNCER}<h1>package.json</h1><button>Raw</button><textarea aria-label="file content" readonly></textarea>`;
const REPO = `<!doctype html><html><head><title>expressjs/express</title></head><body>${ANNOUNCER}<h1>expressjs/express</h1>
<button onclick="window.__fixture.log('file', {}); document.body.innerHTML = '${BLOB.replace(/"/g, "&quot;")}'">package.json</button></body></html>`;

scenario("live:r6-empty-alert-is-no-error-done-on-the-blob-page", ROW, async (w) => {
  await free(w);
  w.browser.serve("code.test", () => ({ html: REPO }));
  w.model.use({ explore_act: (req) => {
    const v = viewOf(req);
    if (v.noPage) return { op: "OPEN", url: "https://code.test/", reason: "open the repo" };
    const file = button(v, /^package\.json$/);
    if (file && !v.done.some((d) => /package/i.test(d))) return { op: "CLICK", target_id: file.id, reason: "open package.json" };
    return { op: "DONE", reason: "package file is open" };
  } });
  const id = await startOn(w, "code.test", "on code.test open package.json of express");
  await w.idle(6000).catch(() => undefined);
  const run = await runById(w, id);
  assert.equal(w.browser.events.filter((e) => e.kind === "file").length, 1, "package.json was opened once");
  assert.deepEqual(await yourTurns(w), [], `no "do it yourself" card (phase ${run?.loopState.training?.phase}, last error ${run?.loopState.training?.lastError})`);
  assert.doesNotMatch(run?.loopState.training?.lastError ?? "", /error\(s\)/, "no DONE refused for an error the page does not show");
  assert.equal(run?.status, "done", `the run ended done (status ${run?.status})`);
  await leave(w, run as never);
});

// Live run 7 (gh-file-l2, main 9ba4593): package.json was open and every plan item ticked, but the explorer (the file's lines
// are value-blind, the code box reads "disabled") pressed the already shown "Code" view 3 times ("show file code view") and
// the user was asked. Code now asks the final check itself once the plan is all ticked; a "no" there costs no try.
const BLOB7 = `${ANNOUNCER}<h1>package.json</h1><button>Code</button><button>Blame</button><textarea aria-label="file content" readonly></textarea>`;
const REPO7 = `<!doctype html><html><head><title>expressjs/express</title></head><body>${ANNOUNCER}<h1>expressjs/express</h1>
<button onclick="window.__fixture.log('file', {}); document.body.innerHTML = '${BLOB7.replace(/"/g, "&quot;")}'">package.json</button></body></html>`;

scenario("live:r7-plan-done-look-ends-on-the-blob-page", { ...ROW, before: () => { setQualityFirst(true); setStepCalls("one"); } }, async (w) => {
  await free(w);
  // The run starts on another page of the site, so the explorer's OPEN of the repo runs (and ticks the plan's one item).
  w.browser.serve("code.test", ({ url }) => ({ html: url.pathname === "/start" ? "<!doctype html><html><body><h1>Start</h1><a href=\"/x\">Explore</a></body></html>" : REPO7 }));
  w.model.use({
    task_plan: () => ({ steps: ["Open the repo"] }),
    // The final check sees the file's page by its heading; anything else is not the result.
    effect_check: (req) => (/heading "package\.json"/.test(req.text) ? { happened: "yes", reason: "package.json is open" } : { happened: "no", reason: "the file is not open" }),
    explore_act: (req) => {
      const v = viewOf(req);
      if (v.noPage || v.url === "/start") return { op: "OPEN", url: "https://code.test/", reason: "open the repo" };
      const file = button(v, /^package\.json$/);
      if (file) return { op: "CLICK", target_id: file.id, reason: "open package.json" };
      const code = button(v, /^Code$/);
      return code ? { op: "CLICK", target_id: code.id, reason: "show file code view" } : { op: "STUCK", reason: "no code view" };
    },
  });
  const id = await startOn(w, "code.test", "on code.test open package.json of express", "/start");
  await w.idle(6000).catch(() => undefined);
  const run = await runById(w, id);
  assert.equal(run?.status, "done", `the run ended done (status ${run?.status}, last error ${run?.loopState.training?.lastError})`);
  assert.deepEqual(await yourTurns(w), [], "no 'do it yourself' card");
  const finals = w.model.byTool("effect_check").filter((r) => /whole task/.test(r.text));
  assert.ok(finals.length >= 1, "the final check judged the page");
  await leave(w, run as never);
});

// Live runs 5 and 6 (myntra-shoes): the site's own bare error page, served with a 200 here (the live status is not known).
// It is the site's answer, said plainly: never "I can't read this page yet. Open or reload it" after a ~40 s wait.
const OOPS = `<!doctype html><html><head><title>Myntra</title></head><body><div class="container"><h1>Oops! Something went wrong</h1><hr>
<p>Please contact your administrator</p></div></body></html>`;

scenario("live:r6-site-error-page-stops-plainly-whatever-its-status", ROW, async (w) => {
  await free(w);
  w.browser.serve("shop.test", () => ({ html: OOPS }));
  let calls = 0;
  w.model.use({ explore_act: () => { calls++; return { op: "STUCK", reason: "nothing here" }; } });
  const id = await startOn(w, "shop.test", "on shop.test search running shoes under 3000");
  await w.idle(8000).catch(() => undefined);
  const run = await runById(w, id);
  const said = JSON.stringify((await w.human.cards()).map((c) => c.data));
  assert.equal(run?.status, "paused", `the run stopped (status ${run?.status}, phase ${run?.loopState.training?.phase})`);
  assert.match(said, /shop\.test answered with its own error page/, said.slice(0, 400));
  assert.doesNotMatch(said, /can't read this page yet/, "never the loading card");
  assert.equal(calls, 0, "no explorer call on a page with nothing to work on");
  // Live run 13 (myntra-shoes L1, ae-search-l3): the card named the error page, but the chat's last words were "The task
  // stopped, and I do not know why. Try again later.": no code kind was kept. Now the stop fact names it, and code replaces
  // any "I do not know why" the model still writes.
  assert.equal(run?.loopState.training?.refused, "site_error", "code keeps why the run stopped");
  const event = w.model.byTool("brain_reply");
  assert.ok(event.length > 0, "the stop got the brain's own sentence (the run event)");
  for (const r of event) assert.match(r.text, /Why it stopped: the site answered with an error page/, "the event sentence is told the real reason");
  w.model.use({ brain_reply: (req) => intentReply(req, { intent: "question" }, { reply: "The task stopped, and I do not know why. Try again later." }) });
  await w.human.say("why did it stop?");
  const words = JSON.stringify((await w.human.cards()).map((c) => c.data));
  assert.doesNotMatch(words, /do not know why/, "the sentence never reaches the user");
  assert.match(words, /the card above says what happened/);
  await leave(w, run as never);
});

// Live run 7 (ae-search-l1): automationexercise.com kept the CI browser on its anti-bot "Please wait while your request is being
// verified..." page for the whole load wait, and the run said "I can't read this page yet. Open or reload it in the site tab".
// The site refusing this browser is said plainly and the run stops; a page that passes its check soon after is worked as usual.
const VERIFYING = `<!doctype html><html><head><title></title></head><body><div style="color:#4a8f5a">Please wait while your request is being verified...</div>
<script>/* proof-of-work, then reload */</script></body></html>`;

scenario("pop7:verifying-interstitial-is-a-bot-wall-said-plainly", ROW, async (w) => {
  await free(w);
  w.browser.serve("shop.test", () => ({ html: VERIFYING }));
  let calls = 0;
  w.model.use({ explore_act: () => { calls++; return { op: "STUCK", reason: "nothing here" }; } });
  const id = await startOn(w, "shop.test", "on shop.test search tshirt and tell me the first 3 products");
  await w.idle(8000).catch(() => undefined);
  const run = await runById(w, id);
  const said = JSON.stringify((await w.human.cards()).map((c) => c.data));
  assert.equal(run?.status, "paused", `the run stopped (status ${run?.status}, phase ${run?.loopState.training?.phase})`);
  assert.match(said, /shop\.test is blocking automated browsing: it keeps this browser on its \\"your request is being verified\\" page/, said.slice(0, 500));
  assert.doesNotMatch(said, /can't read this page yet/, "never the loading card");
  assert.equal(calls, 0, "no explorer call on the interstitial");
  assert.equal(run?.loopState.training?.refused, "bot_wall", "the chat's last words name a bot wall");
  await leave(w, run as never);
});

scenario("pop7:verifying-interstitial-that-passes-is-worked-as-usual", ROW, async (w) => {
  await free(w);
  // The check passes by itself after ~2 s (a real browser's proof-of-work): then the shop page is drawn in its place.
  const passes = VERIFYING.replace("<script>/* proof-of-work, then reload */</script>",
    `<script>setTimeout(() => { document.body.innerHTML = '<h1>All Products</h1><input aria-label="Search Product"><button>Search</button><a href="/cart">Cart</a>'; }, 2000)</script>`);
  w.browser.serve("shop.test", () => ({ html: passes }));
  let calls = 0;
  w.model.use({ explore_act: () => { calls++; return { op: "STUCK", reason: "stop here" }; } });
  const id = await startOn(w, "shop.test", "on shop.test search tshirt and tell me the first 3 products");
  await w.idle(8000).catch(() => undefined);
  const run = await runById(w, id);
  const said = JSON.stringify((await w.human.cards()).map((c) => c.data));
  assert.doesNotMatch(said, /blocking automated browsing/, "a check that passed is no wall");
  assert.ok(calls > 0, "the explorer worked the shop page");
  await leave(w, run as never);
});

// Live run 8 (yt-play-l2): the asked song's plain result opened on "Video unavailable / This content isn't available" (player error
// markup trimmed from the live watch page), and so did every video after it; the run searched and clicked again for 8 minutes.
// Now: the first such page is a note to the explorer (another plain result, once); a second after a later step is a plain stop.
const UNPLAYABLE = (next: string) => `<!doctype html><html><head><title>YouTube</title></head><body><div id="player">
<div class="ytp-error" role="alert"><div class="ytp-error-content-wrap"><div class="ytp-error-content-wrap-reason"><span>Video unavailable</span></div>
<div class="ytp-error-content-wrap-subreason"><span>This content isn’t available.</span></div></div></div></div>
<h1>Jai Ho (You Are My Destiny)</h1><a href="/results">Back to results</a>${next}</body></html>`;

scenario("live:r8-video-unavailable-twice-stops-plainly", ROW, async (w) => {
  await free(w);
  w.browser.serve("video.test", (req) => {
    if (req.url.pathname === "/results") return { html: `<!doctype html><html><head><title>Results - YouTube</title></head><body><h1>Results</h1><a href="/watch?v=a">Official music video</a></body></html>` };
    // The first video's page lists another plain video of the song beside the player (YouTube's "Up next").
    return { html: UNPLAYABLE(req.url.searchParams.get("v") === "a" ? `<aside><a href="/watch?v=b">Full song audio</a></aside>` : "") };
  });
  const notes: string[] = [];
  let clicks = 0;
  w.model.use({ explore_act: (req) => {
    const v = viewOf(req);
    notes.push(JSON.stringify(req));
    // Link labels are not in the view (free text): the first link of each page is the result, then the other video.
    const go = v.rows.filter((r) => r.role === "link").at(-1);
    if (go && clicks < 2) { clicks++; return { op: "CLICK", target_id: go.id, reason: clicks === 1 ? "click the plain result" : "click another plain video of the song" }; }
    return { op: "DONE", reason: "it plays" };
  } });
  const id = await startOn(w, "video.test", "on video.test play the song jai ho", "/results");
  await w.idle(12000).catch(() => undefined);
  const run = await runById(w, id);
  const said = JSON.stringify((await w.human.cards()).map((c) => c.data));
  assert.equal(run?.status, "paused", `the run stopped (status ${run?.status}, phase ${run?.loopState.training?.phase}; ${clicks} clicks)`);
  assert.equal(run?.loopState.training?.refused, "no_playback", "code keeps why the run stopped");
  assert.match(said, /video\.test does not play videos in this browser: each video it opened says it is unavailable/, said.slice(0, 500));
  assert.ok(notes.some((n) => n.includes("does not play in this browser")), "the first unavailable page was a note to the explorer");
  assert.ok(w.browser.liveTabs().some((t) => /watch\?v=b/.test(t.url)), "it tried another plain video before it stopped");
  assert.doesNotMatch(said, /next step in the/i, "no hand-off of a step the site refuses");
  await leave(w, run as never);
});

// Live run 10 (yt-play-l3): the Mix moved on to the next unavailable video by itself (index=2 ... 27), with no step of the run, so
// "again after a later step" never came; the tab looped for 8 minutes. Fresh looks at unavailable videos with no step stop it too.
scenario("live:r10-mix-moving-on-by-itself-stops-plainly", ROW, async (w) => {
  await free(w);
  // Each watch page says unavailable and moves on to the next video of the Mix by itself (YouTube's autoplay skip).
  w.browser.serve("video.test", (req) => {
    const n = Number(req.url.searchParams.get("index") ?? "1");
    return { html: UNPLAYABLE(`<script>setTimeout(() => location.replace("/watch?v=v${n + 1}&list=RDx&index=${n + 1}"), 800)</script>`) };
  });
  let asks = 0;
  w.model.use({ explore_act: () => { asks++; return { op: "WAIT", reason: "wait for the video to play" }; } });
  const id = await startOn(w, "video.test", "on video.test play the song jai ho", "/watch?v=v1&list=RDx&index=1");
  await w.idle(12000).catch(() => undefined);
  const run = await runById(w, id);
  const said = JSON.stringify((await w.human.cards()).map((c) => c.data));
  assert.equal(run?.status, "paused", `the run stopped (status ${run?.status}, phase ${run?.loopState.training?.phase}; ${asks} explorer asks)`);
  assert.equal(run?.loopState.training?.refused, "no_playback", "code keeps why the run stopped");
  assert.equal(run?.loopState.training?.steps.length ?? 0, 0, "no step was needed for the stop");
  assert.match(said, /video\.test does not play videos in this browser/, said.slice(0, 500));
  assert.ok(asks <= 3, `a bounded number of explorer turns before the stop (${asks})`);
  await leave(w, run as never);
});

// ── 3. A bot wall: the site blocks automated browsing ──────────────────────────────────────────────────────────────────

const WALL = `<!doctype html><html><head><title>YouTube</title></head><body><div id="player"><div>Sign in to confirm you’re not a bot</div>
<div>This helps protect our community.</div><button onclick="window.__fixture.log('signin', {})">Sign in</button></div></body></html>`;

scenario("run4:bot-wall-says-the-site-blocks-automated-browsing", ROW, async (w) => {
  await free(w);
  w.browser.serve("video.test", () => ({ html: WALL }));
  let calls = 0;
  w.model.use({ explore_act: (req) => {
    calls++;
    const v = viewOf(req);
    const b = button(v, /^Sign in$/);
    return b ? { op: "CLICK", target_id: b.id, reason: "sign in" } : { op: "STUCK", reason: "cannot go on" };
  } });
  const id = await startOn(w, "video.test", "play jai ho on video.test", "/watch?v=x");
  await w.idle(4000).catch(() => undefined);
  const run = await runById(w, id);
  assert.equal(run?.status, "paused", `the run stopped (status ${run?.status}, phase ${run?.loopState.training?.phase})`);
  assert.equal(calls, 0, "no explorer call on the wall (nothing to press there)");
  assert.equal(w.browser.events.filter((e) => e.kind === "signin").length, 0, "never a press on the wall's Sign in");
  const said = JSON.stringify((await w.human.cards()).map((c) => c.data));
  assert.match(said, /video\.test is blocking automated browsing: it asks to confirm you are not a bot/, said.slice(0, 400));
  assert.doesNotMatch(said, /next step in the/i, "no 'do the next step in the tab'");
  assert.deepEqual(await yourTurns(w), [], "no your-turn card: it is no step of the user's");
  // Live run 5: the card said it, but the chat's last words were "I stopped after the search step, and I do not know why":
  // the brain's state said "the exact reason is not known". Code keeps the refusal, and the stop fact names it.
  assert.equal(run?.loopState.training?.refused, "bot_wall", "code keeps why the run stopped");
  // Live run 6 (main without the fix): the chat's own words right after the stop, with no question asked, were still "The
  // task stopped, and I do not know why" (yt-play-l1..l4, youtube-play, novice-youtube-typo). That is the run event's sentence.
  const event = w.model.byTool("brain_reply");
  assert.ok(event.length > 0, "the stop got the brain's own sentence (the run event)");
  for (const r of event) assert.match(r.text, /Why it stopped: the site refuses automated browsing/, "the event sentence is told the real reason");
  w.model.use({ brain_reply: (req) => intentReply(req, { intent: "question" }, { reply: "The site refuses automated browsing." }) });
  await w.human.say("why did it stop?");
  const asked = w.model.byTool("brain_reply");
  assert.ok(asked.length > 0, "the brain was asked");
  for (const r of asked) {
    assert.match(r.text, /Why it stopped: the site refuses automated browsing/, "every brain call after the stop gets the real reason");
    assert.doesNotMatch(r.text, /Why it stopped: the exact reason is not known/);
  }
  await leave(w, run as never);
});
