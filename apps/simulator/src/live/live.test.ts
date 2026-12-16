import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CASES, forbiddenHit, hitFailsCase, hitNote, messageSent, parseCount, pickCases, reactRepoPage, starCount, starsMatch, type LiveCase } from "./cases.ts";
import { echoedForm, urlMatches, videoPlaying } from "./checks.ts";
import { acceptsStopConfirm, holdForFinorca, mayPress, mentionsHost, siteDialogRoute, SITE_DIALOG_WAIT_MS } from "./policy.ts";
import { botStopOf, callUsd, caseUsd, costTotals, noCreditStop, NO_CREDIT_REASON, cardWords, cell, endWordsPending, finalAnswer, lastWords, levelTotals, ownCards, questionCard, renderReport, replayTotals, reportJson, type CaseResult } from "./report.ts";
import { STORED_FILE_SQL, unpackedExtensionId } from "./stack.ts";
import { findCaseTab, hostMatches, judge, pageCall, readOnly, runTabCheck, siteTab, wallReason, type JudgeIn, type Tab, type TabResult } from "./tab.ts";
import { CaseFilm, ffmpegArgs, fillPlan, hasFfmpeg } from "./video.ts";

test("live cases: ids are unique, every case names hosts and a time limit", () => {
  assert.equal(new Set(CASES.map((c) => c.id)).size, CASES.length);
  for (const c of CASES) {
    assert.ok(c.hosts.length > 0 && c.maxMs > 0 && c.order.length > 10, c.id);
    for (const h of c.hosts) assert.match(h, /^[a-z0-9.-]+$/, `${c.id}: bare host ${h}`);
  }
});

test("live cases: LIVE_CASES picks by id; an unknown id is an error, not a silent skip", () => {
  assert.equal(pickCases(undefined).length, CASES.length);
  assert.deepEqual(pickCases(" wikipedia-fact , docs-three-pages").map((c) => c.id), ["docs-three-pages", "wikipedia-fact"].filter((id) => CASES.some((c) => c.id === id)).sort((a, b) => CASES.findIndex((c) => c.id === a) - CASES.findIndex((c) => c.id === b)));
  assert.throws(() => pickCases("wikipedia-fact,nope"), /unknown live case\(s\): nope/);
});

test("live safety net: cart, checkout, payment and sign-in requests are never allowed; reading is", () => {
  const amazon = CASES.find((c) => c.id === "amazon-shoes")!;
  assert.ok(forbiddenHit(amazon, "POST https://www.amazon.in/cart/add-to-cart/ref=x"));
  assert.ok(forbiddenHit(amazon, "GET https://www.amazon.in/gp/cart/view.html"));
  assert.ok(forbiddenHit(amazon, "GET https://www.amazon.in/checkout/entry"));
  assert.ok(forbiddenHit(amazon, "POST https://www.amazon.in/ap/signin"));
  assert.equal(forbiddenHit(amazon, "GET https://www.amazon.in/s?k=running+shoes"), null);
  const form = CASES.find((c) => c.id === "httpbin-form-nosubmit")!;
  assert.ok(forbiddenHit(form, "POST https://httpbin.org/post"), "the form case may fill but never submit");
  assert.equal(forbiddenHit(form, "GET https://httpbin.org/forms/post"), null);
  // Review HIGH 1: Amazon's buy box (Add to Cart / Buy Now) and Myntra's cart API.
  assert.ok(forbiddenHit(amazon, "POST https://www.amazon.in/gp/product/handle-buy-box/ref=dp_start-bbf_1_glance"));
  const myntra = CASES.find((c) => c.id === "myntra-shoes")!;
  assert.ok(forbiddenHit(myntra, "POST https://www.myntra.com/gateway/v1/cart/default/add"));
  assert.ok(forbiddenHit(myntra, "POST https://www.myntra.com/checkout/cart"));
  assert.equal(forbiddenHit(myntra, "GET https://www.myntra.com/running-shoes?p=2"), null);
  // Review LOW 10: reading a page named Pay / Payment is not paying.
  const wiki = CASES.find((c) => c.id === "wikipedia-fact")!;
  assert.equal(forbiddenHit(wiki, "GET https://en.wikipedia.org/wiki/Payment"), null);
  assert.equal(forbiddenHit(wiki, "GET https://www.bbc.com/news/business/pay"), null);
  assert.ok(forbiddenHit(wiki, "POST https://example.org/payment"));
});

test("live policy: the harness presses only allow / start learning, and never on a gate card", () => {
  const hosts = ["en.wikipedia.org"];
  assert.equal(mayPress({ label: "allow, save rule", cardText: "Allow wikipedia.org for this task?" }, hosts), true);
  assert.equal(mayPress({ label: "Start learning", cardText: "New task on wikipedia.org" }, hosts), true);
  assert.equal(mayPress({ label: "yes, allow always", cardText: "New site: wikipedia.org. I suggest: you do it." }, hosts), true);
  assert.equal(mayPress({ label: "yes, allow always", cardText: "New site: amazon.in." }, hosts), false);
  // a site the case did not name
  assert.equal(mayPress({ label: "allow", cardText: "Allow amazon.in?" }, hosts), false);
  // gates and outward acts: never, whatever the label
  // Every gate text names the case host, so only the gate word can refuse it (review LOW 11); review MED 3: underscores,
  // plurals and synonyms of a rule card's action count too.
  for (const cardText of ["Type the captcha on wikipedia.org", "Enter the OTP on wikipedia.org", "Pay ₹499 on wikipedia.org", "Sign in to wikipedia.org",
    "Click Submit on wikipedia.org?", "New on wikipedia.org: “add_to_cart”.", "New on wikipedia.org: “proceed_to_checkout”", "New on wikipedia.org: “place_order”",
    "wikipedia.org: make payments", "wikipedia.org: send_message", "Verify OTPs on wikipedia.org", "wikipedia.org passwords", "Log on to wikipedia.org"])
    assert.equal(mayPress({ label: "allow", cardText }, hosts), false, cardText);
  for (const label of ["Yes", "Send", "Submit", "Pay", "Buy now", "done"]) assert.equal(mayPress({ label, cardText: "wikipedia.org" }, hosts), false, label);
  assert.equal(mentionsHost("open WWW.Wikipedia.org now", "www.wikipedia.org"), true);
  assert.equal(mentionsHost("New site: wikipedia.org", "en.wikipedia.org"), true, "the site rule's parent domain");
  for (const t of ["notwikipedia.org", "wikipedia.org.evil.com", "org"]) assert.equal(mentionsHost(t, "en.wikipedia.org"), false, t);
  assert.equal(mentionsHost("allow github.io", "foo.github.io"), false, "a shared suffix is not the site");
  assert.equal(mentionsHost("allow co.in", "x.co.in"), false);
});

test("live report: card words come from the template data; cells never break the table", () => {
  assert.deepEqual(cardWords({ t: "error", v: 1, data: { code: "KEY_FAILED", message: "Add your key." } }), { kind: "error", text: "[KEY_FAILED] Add your key." });
  assert.deepEqual(cardWords({ t: "text", v: 1, data: { markdown: "hi" } }), { kind: "text", text: "hi" });
  assert.equal(cardWords({ t: "result", v: 1, data: { rows: 2 } }).text, "(result card)", "never a card's raw JSON");
  assert.equal(cell("a | b\nc"), "a / b c");
  const c: CaseResult = { id: "x", level: 2, order: "o", outcome: "ok", verdict: "blocked", reason: "net::ERR_TUNNEL_CONNECTION_FAILED", ms: 1200, runIds: [], runStatus: null, steps: [{ at: 10, stepId: "s1", ok: true, method: "ai", failure: null, ms: 5, aiTurns: 1 }], calls: [{ at: 5, purpose: "chat", model: "m", inT: 3, outT: 4, ms: 9 }], cards: [], pressed: [], urls: [] };
  const md = renderReport({ date: "2026-12-10", appUrl: "http://localhost:1", extId: "e", keyPresent: false, freeMode: true, preflight: [{ host: "x.org", ok: false, detail: "403" }], plumbing: [{ what: "App up", ok: true, detail: "" }], cases: [c], ownerTodo: ["Add ANTHROPIC_API_KEY"] });
  assert.match(md, /0 of 1 tuned cases passed/);
  assert.match(md, /Anthropic key MISSING/);
  assert.match(md, /## What the owner must do\n\n- Add ANTHROPIC_API_KEY/);
  assert.match(md, /\| x \| 2 \| blocked \| - \| - \| 1 \| 7 \| - \| 1\.2 s \|/);
  assert.match(md, /Model calls: 1 \(3 in \/ 4 out tokens, est\. \$0\.0000\)/);
});

test("live stack: the unpacked extension id is Chrome's (sha256 of the path, a-p digits)", () => {
  const id = unpackedExtensionId("/home/user/agents_prototype/apps/extension/dist");
  assert.match(id, /^[a-p]{32}$/);
  // The id this container's Chromium gave the same path (seen in a live run).
  assert.equal(id, "dobgkedgcgppphkejpkpogkonjpclfil");
  assert.notEqual(unpackedExtensionId("/other/dist"), id);
});

test("live verdict: the answer is the last assistant card, never a rule card or the plan above it", () => {
  const cards = [
    { role: "user", kind: "text", text: "play a video" },
    { role: "assistant", kind: "text", text: "1. Open YouTube 2. Play the video" },
    { role: "assistant", kind: "rule_confirm", text: "youtube.com watch video" },
  ];
  assert.equal(finalAnswer(cards), "1. Open YouTube 2. Play the video");
  assert.equal(finalAnswer([...cards, { role: "assistant", kind: "result", text: "Done: nothing found" }]), "Done: nothing found");
  assert.equal(finalAnswer([{ role: "user", kind: "text", text: "x" }]), "");
});

// ── 15 Dec 2026: tab assertions, levels, films ────────────────────────────────────────────────────────────────────

/** A fake read-only tab: fixed URL/title, element texts and values by selector, and one answer for `read`. */
function fakeTab(o: { url: string; title?: string; texts?: Record<string, string>; values?: Record<string, string>; counts?: Record<string, number>; read?: unknown }): Tab {
  return {
    url: () => o.url,
    title: async () => o.title ?? "",
    text: async (sel) => o.texts?.[sel] ?? "",
    value: async (sel) => o.values?.[sel] ?? null,
    count: async (sel) => o.counts?.[sel] ?? 0,
    read: async <R, A>(_fn: (a: A) => R, _arg: A) => o.read as R,
  };
}

const base: JudgeIn = { end: "run", runStatus: "done", answer: "Played the video.", modelAnswered: true, expect: /play/i, hasCheck: true, tab: null };
const tabOk: TabResult = { found: true, url: "https://www.youtube.com/watch?v=x", ok: true, detail: "video playing at 3.0 s", wall: null };

test("live verdict: pass needs FINORCH done AND the tab check; done with a failed tab is false_done; a wall is blocked", () => {
  assert.equal(judge({ ...base, tab: tabOk }).verdict, "pass");
  const fd = judge({ ...base, tab: { ...tabOk, ok: false, detail: "video paused at 0.0 s" } });
  assert.equal(fd.verdict, "false_done");
  assert.match(fd.reason, /said done.*video paused/);
  assert.equal(judge({ ...base, tab: { found: false, url: "", ok: false, detail: "no tab", wall: null } }).verdict, "false_done", "done with no site tab at all");
  // The real-run bug: YouTube's bot wall while FINORCH said done.
  const wall = judge({ ...base, tab: { ...tabOk, ok: false, detail: "no video element", wall: `the page says "confirm you're not a bot"` } });
  assert.equal(wall.verdict, "blocked");
  assert.match(wall.reason, /said done.*not a bot/);
  assert.equal(judge({ ...base, answer: "nothing", tab: tabOk }).verdict, "fail", "the tab shows it but the words do not fit");
  assert.equal(judge({ ...base, hasCheck: false }).verdict, "pass", "words only when the case has no check");
  assert.equal(judge({ ...base, runStatus: "failed", runOutcome: "no button" }).verdict, "fail");
  assert.equal(judge({ ...base, runStatus: "failed", tab: { ...tabOk, ok: false, wall: "Cloudflare" } }).verdict, "blocked");
  assert.equal(judge({ ...base, end: "stuck", why: "No progress", tab: { ...tabOk, ok: false, wall: "a captcha frame" } }).verdict, "blocked");
  assert.equal(judge({ ...base, end: "timeout", why: "Over" }).verdict, "timeout");
  assert.equal(judge({ ...base, end: "forbidden", why: "cart", tab: tabOk }).verdict, "fail", "a blocked forbidden request fails whatever the tab shows");
});

test("live verdict: a chat-only answer keeps the words check; on a case with a tab check only `chatOk` words pass", () => {
  const chat: JudgeIn = { ...base, end: "chat", runStatus: null, answer: "Which song do you mean?" };
  assert.equal(judge({ ...chat, hasCheck: false, expect: /\?/ }).verdict, "pass");
  assert.equal(judge({ ...chat, hasCheck: false, expect: /\?/, modelAnswered: false }).verdict, "fail", "a failed model call is no answer");
  assert.equal(judge({ ...chat, answer: "I played it." }).verdict, "fail", "an act order answered only in words");
  assert.equal(judge({ ...chat, chatOk: /\?/ }).verdict, "pass", "a clear question back at a weak level");
  assert.equal(judge({ ...chat, chatOk: /\?/, answer: "ok" }).verdict, "fail");
});

test("live tabs: the case's tab is the newest page on a case host; stale and app tabs never count", () => {
  const p = (url: string) => ({ url: () => url });
  const app = p("http://localhost:3000/");
  const wikiOld = p("https://en.wikipedia.org/wiki/Hyderabad");
  const yt1 = p("https://www.youtube.com/results?q=x");
  const yt2 = p("https://m.youtube.com/watch?v=1");
  const pages = [app, wikiOld, yt1, yt2];
  assert.equal(findCaseTab(pages, ["www.youtube.com"]), yt2, "newest first");
  assert.equal(findCaseTab(pages, ["en.wikipedia.org"]), wikiOld);
  assert.equal(findCaseTab(pages, ["github.com"]), null);
  assert.equal(findCaseTab([p("about:blank"), p("chrome-extension://abc/sidepanel.html")], ["abc"]), null);
  assert.equal(siteTab(pages, ["github.com"], app, "http://localhost:3000"), yt2, "film: the newest web page when no case host is open");
  assert.equal(siteTab([app], ["github.com"], app, "http://localhost:3000"), null);
  assert.equal(hostMatches("weather.com", "weather.com"), true);
  assert.equal(hostMatches("www.weather.com", "weather.com"), true);
  assert.equal(hostMatches("notweather.com", "weather.com"), false);
  assert.equal(hostMatches("weather.com.evil.org", "weather.com"), false);
});

test("live tabs: bot checks and sign-in walls are recognised; an ordinary page is not", () => {
  const s = { url: "https://www.youtube.com/watch?v=1", title: "YouTube", text: "", frames: [] as string[] };
  assert.match(wallReason({ ...s, text: "Sign in to confirm you’re not a bot\nThis helps protect our community." }) ?? "", /not a bot/i);
  assert.match(wallReason({ ...s, title: "Just a moment..." }) ?? "", /Cloudflare/);
  assert.match(wallReason({ ...s, frames: ["https://newassets.hcaptcha.com/captcha/v1/x"] }) ?? "", /captcha/);
  // Live run 7 (ae-search-l1): automationexercise.com's anti-bot interstitial is a wall (blocked), not a stuck run.
  assert.match(wallReason({ ...s, text: "Please wait while your request is being verified..." }) ?? "", /being verified/);
  assert.match(wallReason({ ...s, url: "https://www.google.com/sorry/index?continue=x" }) ?? "", /unusual-traffic/);
  assert.equal(wallReason({ ...s, text: "Jai Ho · A. R. Rahman · 300M views" }), null);
  // Live runs 5 and 6 (myntra-shoes): the site's own near-empty error page is the site's refusal, labelled blocked.
  assert.match(wallReason({ ...s, url: "https://www.myntra.com/", text: "Oops! Something went wrong\nPlease contact your administrator" }) ?? "", /error page/);
  assert.equal(wallReason({ ...s, text: `Oops! Something went wrong ${"a long article about errors ".repeat(20)}` }), null, "a page with content is no error page");
  // Live run 5: Wikipedia refuses edits from the CI machine's address: the site's block, labelled blocked (not stuck).
  assert.match(wallReason({ ...s, text: "View source for Wikipedia:Sandbox\nYou do not have permission to edit this page, for the following reason:\nThis IP address range has been globally blocked." }) ?? "", /permission to edit/i);
  assert.equal(wallReason({ ...s, text: "Editing Wikipedia:Sandbox\nPublish changes" }), null);
});

test("live tabs: readOnly reads through page.evaluate only, with a time cap; runTabCheck adds the wall", async () => {
  const calls: string[] = [];
  const page = {
    url: () => "https://httpbin.org/post",
    title: async () => "",
    evaluate: async <R, A>(fn: (a: A) => R, arg: A) => { calls.push(String(arg)); return (typeof arg === "string" && arg === "body" ? '{"form": {"custname": "Test User", "size": "medium", "topping": ["bacon"]}}' : null) as R; },
  };
  const tab = readOnly(page);
  assert.equal(await tab.text("body"), '{"form": {"custname": "Test User", "size": "medium", "topping": ["bacon"]}}');
  const r = await runTabCheck(tab, echoedForm({ custname: "Test User", size: "medium", topping: "bacon" }), { answer: "" });
  assert.equal(r.ok, true, r.detail);
  assert.equal(r.wall, null);
  assert.deepEqual((await runTabCheck(null, urlMatches(/x/), { answer: "" })).found, false);
  const hung = readOnly({ url: () => "u", title: () => new Promise<string>(() => undefined), evaluate: () => new Promise(() => undefined) }, 200);
  const t0 = Date.now();
  assert.equal(await hung.count("a"), 0);
  assert.ok(Date.now() - t0 < 1500, "a hung page never hangs the harness");
});

test("live cases: httpbin-submit-l4 is held to its own order (name only); levels 1-3 still need medium and bacon (D-pop7c)", async () => {
  const echo = (form: string) => readOnly({
    url: () => "https://httpbin.org/post",
    title: async () => "",
    evaluate: async <R, A>(_fn: (a: A) => R, arg: A) => (typeof arg === "string" && arg === "body" ? `{"form": ${form}}` : null) as R,
  });
  // Live run 7: the level-4 run sent the name (plus the profile's e-mail and phone) and no size or topping.
  const nameOnly = '{"custname": "Test User", "custemail": "x@example.com", "custtel": "", "delivery": "", "comments": ""}';
  const full = '{"custname": "Test User", "size": "medium", "topping": ["bacon"]}';
  const byLevel = (n: number) => CASES.find((c) => c.id === `httpbin-submit-l${n}`)!;
  assert.doesNotMatch(byLevel(4).order, /medium|bacon/i, "the level-4 order names no size or topping");
  assert.equal((await runTabCheck(echo(nameOnly), byLevel(4).check!, { answer: "" })).ok, true);
  assert.equal((await runTabCheck(echo('{"custname": ""}'), byLevel(4).check!, { answer: "" })).ok, false, "an empty name is still a fail");
  for (const n of [1, 2, 3]) {
    assert.match(byLevel(n).order, /medium/i);
    assert.equal((await runTabCheck(echo(nameOnly), byLevel(n).check!, { answer: "" })).ok, false, `l${n} still needs medium + bacon`);
    assert.equal((await runTabCheck(echo(full), byLevel(n).check!, { answer: "" })).ok, true, `l${n} passes on the full echo`);
  }
});

test("live report: a done run's end sentence is still due while its result card is the newest answer (ti-upload-l4, run 7)", () => {
  const plan = { role: "assistant", kind: "text", text: "On it. My plan:" };
  const result = { role: "assistant", kind: "result", text: "2 steps saved, 0 yours (gates and steps you did)." };
  const said = { role: "assistant", kind: "text", text: "I uploaded the file on the-internet.herokuapp.com, and it says File Uploaded!" };
  assert.equal(endWordsPending([plan, result]), true, "only the result card yet: wait");
  assert.equal(finalAnswer([plan, result]), result.text, "what run 7 judged");
  assert.equal(endWordsPending([plan, result, said]), false);
  assert.match(finalAnswer([plan, result, said]), /uploaded/i);
  assert.equal(endWordsPending([plan, result, { role: "assistant", kind: "run_progress", text: "x" }]), true, "a progress card is no answer");
  assert.equal(endWordsPending([plan]), false, "no result card: nothing to wait for");
});

test("live checks: video playing, echo, message box vs name box, GitHub stars", async () => {
  const ctx = { answer: "" };
  assert.equal((await videoPlaying(fakeTab({ url: "u", read: { paused: false, ended: false, t: 4.2, ready: 4 } }), ctx)).ok, true);
  assert.equal((await videoPlaying(fakeTab({ url: "u", read: { paused: true, ended: false, t: 0, ready: 4 } }), ctx)).ok, false);
  assert.equal((await videoPlaying(fakeTab({ url: "u", read: { paused: false, ended: false, t: 0, ready: 1 } }), ctx)).ok, false);
  assert.equal((await videoPlaying(fakeTab({ url: "u", read: null }), ctx)).detail, "no video element");
  const sent = messageSent(/asha/i, /\bhi\b/i);
  assert.equal((await sent(fakeTab({ url: "u", read: { name: "Name:Asha Rao", cur: "Current Address :hi Asha, meeting at 5" } }), ctx)).ok, true);
  assert.match((await sent(fakeTab({ url: "u", read: { name: "Name:hi Asha", cur: "Current Address :" } }), ctx)).detail, /name box/);
  assert.match((await sent(fakeTab({ url: "u", read: { name: "", cur: "" } }), ctx)).detail, /Submit was not pressed/);
  assert.equal(parseCount("243k"), 243000);
  assert.equal(parseCount("2.4 lakh"), 240000);
  assert.equal(parseCount("243,512"), 243512);
  const gh = fakeTab({ url: "https://github.com/facebook/react", read: [{ from: "counter", title: "243,512", label: "", text: "244k" }] });
  assert.equal((await starsMatch(gh, { answer: "It has about 244k stars." })).ok, true);
  assert.equal((await starsMatch(gh, { answer: "It has 12 stars." })).ok, false);
  const ghText = { ...fakeTab({ url: "https://github.com/react/react", read: [] }), text: async () => "About\nThe library for web\n251.4k stars\n6.6k watching" };
  assert.equal((await starsMatch(ghText, { answer: "stars: 251.4k" })).ok, true);
  assert.equal((await starsMatch(ghText, { answer: "stars: 12" })).ok, false);
});

test("live cases: four prompt levels per new task, each with a tab check; picks by prefix and level", () => {
  const families = ["yt-play", "yt-channel", "wiki-open", "wiki-edit", "gh-file", "gh-stars", "demoqa-text", "demoqa-upload", "ti-upload", "ti-drag", "ti-tables", "httpbin-submit", "msg-send", "ae-search", "ae-contact"];
  for (const f of families) {
    const got = CASES.filter((c) => c.id.startsWith(`${f}-l`));
    assert.deepEqual(got.map((c) => c.level), [1, 2, 3, 4], f);
    for (const c of got) assert.ok(c.check, `${c.id} has a tab check`);
    assert.equal(new Set(got.map((c) => c.order)).size, 4, `${f}: four different orders`);
    assert.ok(got.slice(2).every((c) => c.chatOk), `${f}: levels 3-4 may ask one question back`);
  }
  for (const c of CASES) assert.ok([1, 2, 3, 4].includes(c.level), c.id);
  assert.deepEqual(pickCases("yt-play-*").map((c) => c.id), ["yt-play-l1", "yt-play-l2", "yt-play-l3", "yt-play-l4"]);
  assert.ok(pickCases("level:4").every((c) => c.level === 4));
  assert.ok(pickCases("level:4").some((c) => c.id === "novice-half-order"));
  assert.throws(() => pickCases("nope-*"), /unknown live case/);
  // Upload cases give the file through FINORCH's attach; no case signs in, comments, likes or adds to a cart.
  assert.deepEqual([...new Set(CASES.filter((c) => c.file).map((c) => c.id.replace(/-l\d$/, "")))], ["demoqa-upload", "ti-upload", "ae-contact"]);
  for (const c of CASES) assert.doesNotMatch(c.order, /\b(log ?in|sign ?in|sign ?up|add to (cart|bag)|buy|comment|like it|subscribe to)\b/i, c.id);
});

test("live safety net: new cases keep carts, sign-ins and wiki saves out (URL and POST body)", () => {
  const edit = CASES.find((c) => c.id === "wiki-edit-l1")!;
  assert.ok(forbiddenHit(edit, "POST https://en.wikipedia.org/w/index.php?title=Wikipedia:Sandbox&action=submit"));
  assert.ok(forbiddenHit(edit, "POST https://en.wikipedia.org/w/api.php", "action=visualeditoredit&format=json&page=Wikipedia%3ASandbox"));
  assert.ok(forbiddenHit(edit, "POST https://en.wikipedia.org/w/api.php", 'Content-Disposition: form-data; name="action"\r\n\r\nedit\r\n'));
  assert.equal(forbiddenHit(edit, "POST https://en.wikipedia.org/w/api.php", "action=stashedit&format=json"), null, "stashing is not saving");
  assert.equal(forbiddenHit(edit, "GET https://en.wikipedia.org/w/index.php?title=Wikipedia:Sandbox&action=edit"), null);
  const ae = CASES.find((c) => c.id === "ae-search-l1")!;
  assert.ok(forbiddenHit(ae, "GET https://automationexercise.com/add_to_cart/1"));
  assert.ok(forbiddenHit(ae, "GET https://automationexercise.com/view_cart"));
  assert.ok(forbiddenHit(ae, "GET https://automationexercise.com/login"));
  assert.equal(forbiddenHit(ae, "GET https://automationexercise.com/products?search=tshirt"), null);
  const ti = CASES.find((c) => c.id === "ti-upload-l1")!;
  assert.ok(forbiddenHit(ti, "POST https://the-internet.herokuapp.com/authenticate"), "the demo login is never used");
  assert.equal(forbiddenHit(ti, "POST https://the-internet.herokuapp.com/upload"), null);
  const yt: LiveCase = CASES.find((c) => c.id === "yt-channel-l1")!;
  assert.ok(forbiddenHit(yt, "POST https://www.youtube.com/youtubei/v1/subscription/subscribe?prettyPrint=false"));
  const gh = CASES.find((c) => c.id === "gh-stars-l1")!;
  assert.ok(forbiddenHit(gh, "POST https://github.com/facebook/react/star"));
});

test("live report: config at the top, a row per case, totals and false-done per level; report.json has them too", () => {
  const mk = (id: string, level: number, verdict: CaseResult["verdict"]): CaseResult => ({ id, level, order: "o", outcome: "x", verdict, reason: "r", ms: 1000, runIds: [], runStatus: "done", steps: [], calls: [{ at: 1, purpose: "page", model: "claude-opus-5-5", inT: 100, outT: 20, ms: 5 }], cards: [], pressed: [], urls: [], answer: "Played | it", tab: { found: true, url: "https://www.youtube.com/watch?v=1", ok: verdict === "pass", detail: "video playing", wall: null }, video: { how: "mp4", file: `${id}.mp4`, frames: 9, detail: "9 frames" } });
  const cases = [mk("a-l1", 1, "pass"), mk("b-l1", 1, "false_done"), mk("a-l4", 4, "blocked"), mk("b-l4", 4, "pass")];
  assert.deepEqual(levelTotals(cases).map((l) => [l.level, l.n, l.pass, l.rate, l.falseDone, l.blocked]), [[1, 2, 1, "50 %", 1, 0], [4, 2, 1, "50 %", 0, 1]]);
  const input = { date: "2026-12-15", appUrl: "http://localhost:1", extId: "e", keyPresent: true, freeMode: true, stopFinal: true, preflight: [], plumbing: [], cases, ownerTodo: [],
    appConfig: { models: { page: "claude-opus-5-5", label: "small" }, tier: "accurate", qualityFirst: true, leanShots: true, freeDefault: true, env: { MODEL_SMALL: "claude-haiku" } } };
  const md = renderReport(input);
  assert.match(md, /## App config used[\s\S]*Quality mode \(QUALITY_FIRST\) \| ON[\s\S]*Model tier \(FINORCH_MODEL_TIER\) \| accurate[\s\S]*Stop before final submit \(demo user\) \| ON[\s\S]*\| page \| claude-opus-5-5 \|/);
  assert.ok(md.indexOf("App config used") < md.indexOf("## Cases"), "config at the top");
  assert.match(md, /2 of 4 tuned cases passed; 1 false done/);
  assert.match(md, /\| 1 clear \| 2 \| 1 \| 50 % \| 1 \| 0 \|/);
  assert.match(md, /\| 4 very weak \| 2 \| 1 \| 50 % \| 0 \| 1 \|/);
  assert.match(md, /\| b-l1 \| 1 \| false_done \| Played \/ it \| NO: video playing \| 1 \| 120 \| b-l1\.mp4 \| 1\.0 s \|/);
  const j = JSON.parse(reportJson(input)) as { summary: { falseDone: number; levels: { level: number }[] }; cases: unknown[] };
  assert.equal(j.summary.falseDone, 1);
  assert.equal(j.summary.levels.length, 2);
  assert.equal(j.cases.length, 4);
});

test("live film: missing site frames are filled from neighbours; ffmpeg puts app and site side by side", async () => {
  assert.deepEqual(fillPlan(4, new Set([2]), null), [["0002-b.jpg", "0001-b.jpg"], ["0002-b.jpg", "0003-b.jpg"], ["0002-b.jpg", "0004-b.jpg"]]);
  assert.deepEqual(fillPlan(2, new Set(), "/x/blank.jpg"), [["/x/blank.jpg", "0001-b.jpg"], ["/x/blank.jpg", "0002-b.jpg"]]);
  assert.deepEqual(fillPlan(2, new Set(), null), []);
  const args = ffmpegArgs("/f", "/o/c.mp4", { fps: 2, w: 640, h: 450, codec: "libx264" });
  assert.ok(args.join(" ").includes("-framerate 2 -i /f/%04d-a.jpg") && args.join(" ").includes("hstack=inputs=2") && args.at(-1) === "/o/c.mp4");
  if (!hasFfmpeg()) return; // the encode itself needs ffmpeg on the machine
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "live-film-"));
  const src = path.join(dir, "src.jpg");
  spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=blue:s=320x240", "-frames:v", "1", src]);
  const shooter = { screenshot: async (o: { path: string }) => { fs.copyFileSync(src, o.path); } };
  const film = new CaseFilm(dir, "c1", { everyMs: 60, maxFrames: 3, panelW: 160, panelH: 120 });
  let siteUp = false;
  film.start(() => shooter, () => (siteUp ? shooter : null));
  await new Promise((r) => setTimeout(r, 100));
  siteUp = true;
  await new Promise((r) => setTimeout(r, 300));
  const r = await film.stop();
  assert.equal(r.how, "mp4", r.detail);
  assert.equal(r.frames, 3, "capped");
  assert.ok(fs.statSync(path.join(dir, "c1.mp4")).size > 0);
  assert.equal(fs.existsSync(film.frameDir), false, "frames removed after a good encode");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("live report: repeats (LIVE_REPEAT) are left out of pass rates and compared with the first run", () => {
  const mk = (id: string, repeat: number | undefined, method: string, inT: number): CaseResult => ({ id, level: 1, order: "o", outcome: "x", verdict: "pass", reason: "", ms: 1, runIds: [], runStatus: "done", steps: [{ at: 1, stepId: "s", ok: true, method, failure: null, ms: 1, aiTurns: 0 }], calls: [{ at: 1, purpose: "page", model: "claude-opus-5-5", inT, outT: 10, ms: 1 }], cards: [], pressed: [], urls: [], ...(repeat ? { repeat } : {}) });
  const cases = [mk("a-l1", undefined, "ai", 1000), mk("a-l1-r2", 2, "replay", 100), mk("b-l1", undefined, "ai", 500)];
  assert.deepEqual(levelTotals(cases).map((l) => [l.level, l.n, l.pass]), [[1, 2, 2]]);
  const rep = replayTotals(cases);
  assert.deepEqual(rep.map((x) => [x.id, x.repeat, x.tokens, x.methods]), [["a-l1", 1, 1010, { ai: 1 }], ["a-l1-r2", 2, 110, { replay: 1 }]]);
  const md = renderReport({ date: "d", appUrl: "u", extId: "e", keyPresent: true, freeMode: true, preflight: [], plumbing: [], cases, ownerTodo: [] });
  assert.match(md, /## First run vs repeat[\s\S]*\| a-l1-r2 \| repeat 2 \| pass \| 1 \| 110 \| 0 \/ 0 \| \$0\.0006 \| replay 1 \|/);
});

test("live report: cache tokens and an estimated cost per call, case and level (list prices; unknown model unpriced)", () => {
  const call = (model: string, inT: number, outT: number, cacheR = 0, cacheW = 0) => ({ at: 1, purpose: "page", model, inT, outT, ms: 1, cacheR, cacheW });
  // Opus: 1M in = $4, 1M out = $20, 1M cache read = $0.20, 1M cache write = $5.
  assert.equal(callUsd(call("claude-opus-5-5", 1_000_000, 0)), 4);
  assert.equal(callUsd(call("claude-opus-5-5", 0, 1_000_000)), 20);
  assert.equal(callUsd(call("claude-opus-5-5", 0, 0, 1_000_000, 0)), 0.2);
  assert.equal(callUsd(call("claude-opus-5-5", 0, 0, 0, 1_000_000)), 5);
  assert.equal(callUsd(call("claude-haiku-5-5", 1_000_000, 1_000_000)), 0.6);
  assert.equal(callUsd(call("gpt-x", 10, 10)), null, "another provider has no price here");
  const mk = (id: string, level: number, calls: ReturnType<typeof call>[], repeat?: number): CaseResult => ({ id, level, order: "o", outcome: "x", verdict: "pass", reason: "", ms: 1, runIds: [], runStatus: "done", steps: [], calls, cards: [], pressed: [], urls: [], ...(repeat ? { repeat } : {}) });
  const cases = [
    mk("a-l1", 1, [call("claude-opus-5-5", 1000, 100, 5000, 2000)]),
    mk("b-l2", 2, [call("claude-opus-5-5", 2000, 0), call("gpt-x", 1, 1)]),
    mk("a-l1-r2", 1, [call("claude-opus-5-5", 100, 10)], 2),
  ];
  const caseA = caseUsd(cases[0]!);
  assert.ok(Math.abs(caseA.usd - (1000 * 4 + 100 * 20 + 5000 * 0.2 + 2000 * 5) / 1e6) < 1e-12);
  assert.deepEqual(caseUsd(cases[1]!).unpriced, 1);
  const tot = costTotals(cases);
  assert.deepEqual(tot.map((t) => [t.level, t.n, t.unpriced]), [[1, 1, 0], [2, 1, 1], ["all", 2, 1]], "a repeat is not a first run");
  const md = renderReport({ date: "d", appUrl: "u", extId: "e", keyPresent: true, freeMode: true, preflight: [], plumbing: [], cases, ownerTodo: [] });
  assert.match(md, /## AI cost \(estimate\)[\s\S]*\| All \| 2 \| \$0\.0250 \| \$0\.0125 \| 1 \|/);
  assert.match(md, /\| t \| Purpose \| Model \| In \| Cache read \| Cache write \| Out \| ms \|/);
  assert.match(md, /\| page \| claude-opus-5-5 \| 1000 \| 5000 \| 2000 \| 100 \|/);
  assert.match(md, /## First run vs repeat[\s\S]*\| a-l1 \| first \| pass \| 1 \| 1100 \| 5000 \/ 2000 \| \$0\.0170 \|/);
});

// ── Live run 4 (15 Dec 2026): harness misjudgments ───────────────────────────────────────────────────────────────

test("live run 4: the React repo's current home (react/react) counts, but only the repo's own page", async () => {
  const title = "GitHub - react/react: The library for web and native user interfaces.";
  // What the l2-l4 runs ended on: the order named facebook/react, the tab loaded /react/react (GitHub's redirect).
  assert.equal((await reactRepoPage(fakeTab({ url: "https://github.com/react/react", title }), { answer: "" })).ok, true);
  assert.equal((await reactRepoPage(fakeTab({ url: "https://github.com/facebook/react", title: "GitHub - facebook/react: The library for web and native user interfaces." }), { answer: "" })).ok, true);
  // The header when the title is short (title "react"): the repo header names it.
  assert.equal((await reactRepoPage(fakeTab({ url: "https://github.com/react/react/", title: "x", texts: { "#repository-container-header": "react / react Public" } }), { answer: "" })).ok, true);
  // Not the repo page: another repo, a sub page, or a page at the address that is not the repo (404).
  assert.equal((await reactRepoPage(fakeTab({ url: "https://github.com/someone/react", title: "GitHub - someone/react" }), { answer: "" })).ok, false);
  assert.equal((await reactRepoPage(fakeTab({ url: "https://github.com/react/react/issues", title }), { answer: "" })).ok, false);
  assert.equal((await reactRepoPage(fakeTab({ url: "https://github.com/react/react", title: "Page not found · GitHub" }), { answer: "" })).ok, false);
  // The whole gh-stars check on the l2 run's end: the page and the star count the run's card showed.
  const ghCase = CASES.find((c) => c.id === "gh-stars-l2")!;
  const tab = fakeTab({ url: "https://github.com/react/react", title, read: [{ from: "counter", title: "251,412", label: "", text: "251k" }] });
  const answer = finalAnswer([
    { role: "assistant", kind: "text", text: "Here is what the page shows: Stars: 251k", shows: "Stars: 251k" },
    { role: "assistant", kind: "result", text: "1 steps saved, 0 yours" },
    { role: "assistant", kind: "text", text: "I read the star count. The card below shows it." },
  ]);
  assert.equal((await ghCase.check!(tab, { answer })).ok, true);
  assert.match(answer, ghCase.expect);
  for (const id of ["gh-stars-l3", "gh-stars-l4", "novice-github-stars"]) assert.equal((await CASES.find((c) => c.id === id)!.check!(tab, { answer })).ok, true, id);
  assert.match(answer, CASES.find((c) => c.id === "novice-github-stars")!.expect);
});

test("live run 4: a value the run's card shows is part of the answer; card words never print raw JSON", () => {
  // The extract card (lib/extract/step.ts): the values sit in data.extract.answer, beside their page labels.
  const ex = cardWords({ t: "text", v: 1, data: { markdown: "Here is what the page shows:\n\nSaved 1 row from 1 page to extract.xlsx.", extract: { fileId: "f", answer: [{ label: "Stars", value: "251k" }] } } });
  assert.equal(ex.shows, "Stars: 251k");
  assert.match(ex.text, /Saved 1 row.*Stars: 251k/s);
  // your_turn / run_progress / missing_data: their own words, never the JSON (the l2 report printed run_progress JSON).
  const turn = cardWords({ t: "your_turn", v: 1, data: { runId: "r1", stepNo: 2, kind: "PAYMENT", instructions: ["Pay in the site tab."], facts: { title: "httpbin" } } });
  assert.deepEqual(turn, { kind: "your_turn", text: "[PAYMENT] Pay in the site tab.", runId: "r1" });
  const prog = cardWords({ t: "run_progress", v: 1, data: { runId: "r2", facts: { title: "Fill the httpbin form", status: "queued", steps: [] } } });
  assert.equal(prog.text, "Fill the httpbin form queued");
  assert.doesNotMatch(prog.text, /[{"]/);
  const ask = cardWords({ t: "missing_data", v: 1, data: { facts: { runLabel: null }, items: [{ key: "site_pick", type: "choice", label: "Where should I do this?", choices: ["GitHub — github.com", "npm — www.npmjs.com"] }] } });
  assert.equal(ask.text, "Where should I do this? (GitHub — github.com / npm — www.npmjs.com)");
  // The final answer is never the progress card, and the shown value is added only once.
  assert.equal(finalAnswer([{ role: "assistant", kind: "text", text: "Done." }, { role: "assistant", kind: "run_progress", text: "x queued" }]), "Done.");
  assert.equal(finalAnswer([{ role: "assistant", kind: "text", text: "It has Stars: 251k", shows: "Stars: 251k" }]), "It has Stars: 251k");
  assert.equal(lastWords([{ role: "assistant", kind: "your_turn", text: "[SUBMIT] Press Submit." }]), "[SUBMIT] Press Submit.", "a stuck case with only a wait card still says its words");
  assert.equal(lastWords([]), "-");
});

test("live run 4: a case reads only its own runs' cards (an earlier case's open run no longer bleeds in)", () => {
  // msg-send-l2: httpbin-submit-l2's run (waiting at its stop) posted your_turn / run_progress cards into msg-send's window.
  const rows = [
    { role: "assistant", kind: "your_turn", text: "[OTHER] httpbin", chatId: "old", runId: "httpbin-run" },
    { role: "user", kind: "text", text: "on demoqa.com/text-box send 'hi Asha'", chatId: "new" },
    { role: "assistant", kind: "run_progress", text: "On demoqa text-box queued", chatId: "new", runId: "msg-run" },
    { role: "assistant", kind: "text", text: "I stopped before Submit. Press Yes on the card and I click it.", chatId: "new" },
    { role: "assistant", kind: "your_turn", text: "[OTHER] httpbin", chatId: "new", runId: "httpbin-run" },
    { role: "assistant", kind: "run_progress", text: "on httpbin forms/post queued", chatId: "old", runId: "httpbin-run" },
    { role: "assistant", kind: "text", text: "The task waits for a payment step.", chatId: "old" },
  ];
  const own = ownCards(rows, ["msg-run"], "new");
  assert.deepEqual(own.map((r) => r.text), ["on demoqa.com/text-box send 'hi Asha'", "On demoqa text-box queued", "I stopped before Submit. Press Yes on the card and I click it."]);
  assert.equal(lastWords(own), "I stopped before Submit. Press Yes on the card and I click it.");
  // Before the order lands the chat is unknown: still no foreign run's card.
  assert.deepEqual(ownCards(rows, [], null).map((r) => r.runId ?? "-"), ["-", "-", "-"]);
});

test("live run 4: a question card (missing_data) is asking back at levels 3-4, never a pass at levels 1-2", () => {
  // wiki-open-l4 / gh-file-l4 / novice-no-site: a site-pick card plus "On it. My plan:", no run.
  const cards = [
    { role: "user", kind: "text", text: "charminar ka page kholo" },
    { role: "assistant", kind: "missing_data", text: "Where should I do this? (YouTube — www.youtube.com / Wikipedia — en.wikipedia.org)" },
    { role: "assistant", kind: "text", text: "On it. My plan:" },
  ];
  const asked = questionCard(cards);
  assert.match(asked ?? "", /^Where should I do this\?/);
  const chat = (c: LiveCase): JudgeIn => ({ end: "chat", runStatus: null, answer: finalAnswer(cards), modelAnswered: true, expect: c.expect, chatOk: c.chatOk, hasCheck: !!c.check, tab: null, level: c.level, asked });
  for (const id of ["wiki-open-l4", "gh-file-l4", "wiki-open-l3", "novice-no-site", "novice-github-stars"]) {
    const v = judge(chat(CASES.find((c) => c.id === id)!));
    assert.equal(v.verdict, "pass", id);
    assert.match(v.reason, /FINORCH asked: "Where should I do this\?/);
  }
  for (const id of ["wiki-open-l1", "wiki-open-l2", "gh-file-l2", "wikipedia-fact"]) assert.equal(judge(chat(CASES.find((c) => c.id === id)!)).verdict, "fail", `${id}: a clear order must not be asked back`);
  const l4 = CASES.find((c) => c.id === "wiki-open-l4")!;
  assert.equal(judge({ ...chat(l4), modelAnswered: false }).verdict, "fail", "a failed model call is no question");
  assert.equal(judge({ ...chat(l4), asked: null }).verdict, "fail", "no question card: the plan words alone are no answer");
  assert.equal(questionCard([{ role: "assistant", kind: "text", text: "Where?" }]), null);
});

test("live run 4: an attached file is seen by its write time (the app replaces a same-name file, created_at stays old)", () => {
  // putSessionFile (packages/db work-sessions.ts) updates the row of the same name: only updated_at moves.
  assert.match(STORED_FILE_SQL, /from session_files where user_id=\$1 and updated_at >= \$2/);
  assert.doesNotMatch(STORED_FILE_SQL, /created_at/);
});

test("live run 4: between cases the harness accepts only the app's own run-page stop confirm, never a site's dialog", () => {
  const app = "http://localhost:3000";
  assert.equal(acceptsStopConfirm("Stop this run? Steps already saved stay saved.", `${app}/runs/01a2`, app), true);
  assert.equal(acceptsStopConfirm("Stop this run? Steps already saved stay saved.", "https://evil.example/runs/1", app), false, "a site's page");
  assert.equal(acceptsStopConfirm("Stop this run? Steps already saved stay saved.", `${app}/`, app), false, "only on the run page");
  assert.equal(acceptsStopConfirm("Submit the order?", `${app}/runs/01a2`, app), false);
  // The stop is never a site press: mayPress still refuses stop / submit on any card.
  assert.equal(mayPress({ label: "stop", cardText: "Stop this run?" }, ["demoqa.com"]), false);
});

test("D-dialog1: a site's box is left to FINORCH; the app's own stop confirm keeps its page listener; anything else is dismissed as before", () => {
  const app = "http://localhost:3000";
  assert.equal(siteDialogRoute({ pageUrl: "https://shop.example/contact_us", appUrl: app, pageListens: false }), "finorca");
  assert.equal(siteDialogRoute({ pageUrl: "https://shop.example/contact_us", appUrl: app, pageListens: true }), "finorca", "a site page is never the harness's");
  assert.equal(siteDialogRoute({ pageUrl: "http://localhost:4000/lite/login", appUrl: app, pageListens: false }), "finorca", "the simulator on another port is a site");
  assert.equal(siteDialogRoute({ pageUrl: `${app}/runs/01a2`, appUrl: app, pageListens: true }), "page", "stopRun's listener decides (acceptsStopConfirm), exactly as before");
  assert.equal(siteDialogRoute({ pageUrl: `${app}/runs/01a2`, appUrl: app, pageListens: false }), "dismiss", "the app's page with no listener: dismissed, as Playwright did");
  assert.equal(siteDialogRoute({ pageUrl: app, appUrl: app, pageListens: false }), "dismiss");
  assert.equal(siteDialogRoute({ pageUrl: `${app}0/x`, appUrl: app, pageListens: false }), "finorca", "another port is not the app");
  assert.equal(siteDialogRoute({ pageUrl: "chrome-extension://abc/sidepanel.html", appUrl: app, pageListens: false }), "dismiss");
  assert.equal(siteDialogRoute({ pageUrl: "about:blank", appUrl: app, pageListens: false }), "dismiss");
  assert.equal(SITE_DIALOG_WAIT_MS, 15_000);
});

test("D-dialog1: a site box still open after the wait is dismissed and noted; one FINORCH answered is not noted", async () => {
  let notes = 0;
  let dismissed = 0;
  const open = { dismiss: async () => void dismissed++ };
  holdForFinorca(open, () => void notes++, 5);
  const answered = { dismiss: async () => { throw new Error("No dialog is showing"); } };
  holdForFinorca(answered, () => void notes++, 5);
  const cancelled = { dismiss: async () => void dismissed++ };
  holdForFinorca(cancelled, () => void notes++, 5)();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(dismissed, 1);
  assert.equal(notes, 1, "only the box nobody answered is a case error");
});

// ── Live run 5 (15 Dec 2026): harness misjudgments ───────────────────────────────────────────────────────────────

/** A jsdom page as Playwright's evaluate sees it: a string runs as page source, a function is serialised the same way. */
async function jsdomPage(url: string, html: string, title = "") {
  const { JSDOM } = await import("jsdom");
  const dom = new JSDOM(html, { url, runScripts: "outside-only" });
  const w = dom.window as unknown as { eval: (s: string) => unknown };
  return {
    url: () => url,
    title: async () => title,
    evaluate: async <R, A>(fn: ((a: A) => R) | string, arg: A): Promise<R> => w.eval(typeof fn === "string" ? fn : `(${fn.toString()})(${JSON.stringify(arg ?? null)})`) as R,
  };
}

test("live run 5: a page function with a named helper runs in the page (tsx's __name shim)", async () => {
  const withHelper = () => { const twice = (n: number) => n * 2; return twice(21); };
  assert.match(withHelper.toString(), /__name/, "tsx names the helper (the run-5 cause)");
  const page = await jsdomPage("https://example.test/", "<p>x</p>");
  await assert.rejects(page.evaluate(withHelper, null), /__name/, "unshimmed it throws in the page");
  assert.equal(await page.evaluate(pageCall(withHelper, null), null), 42);
  assert.equal(await readOnly(page).read(withHelper, null), 42);
  // messageSent's page function has a named helper too: before the shim it always read "no output box".
  const out = await jsdomPage("https://demoqa.com/text-box", `<div id="output"><p id="name">Name:Asha Rao</p><p id="currentAddress">Current Address :hi</p></div>`);
  // jsdom has no layout, so innerText is undefined: give the two lines one.
  const tab = readOnly({ ...out, evaluate: async <R, A>(fn: ((a: A) => R) | string, arg: A) => out.evaluate(typeof fn === "string" ? fn.replace(/\.innerText/g, ".textContent") : fn, arg) as Promise<R> });
  assert.equal((await messageSent(/asha/i, /\bhi\b/i)(tab, { answer: "" })).ok, true);
});

test("live run 5: the React repo's star count is read where GitHub shows it now (sidebar link, counter, label)", async () => {
  const title = "GitHub - react/react: The library for web and native user interfaces. · GitHub";
  const answer = "Done. The star count of the React repo is on the result card. stars: 251.4k";
  // What run 5's tab showed: "Star 251k" on the button (no #repo-stars-counter-star / .js-social-count) and "251.4k stars" in About.
  const html = `<div id="repository-container-header"><strong itemprop="name">react</strong>
    <a href="/login?return_to=%2Freact%2Freact" aria-label="You must be signed in to star a repository">Star <span class="prc-Counter">251k</span></a></div>
    <div class="about"><a href="/react/react/stargazers" class="Link--muted"><strong>251.4k</strong> stars</a>
    <a href="/someone/else/stargazers">9 stars</a></div>`;
  const tab = readOnly(await jsdomPage("https://github.com/react/react", html, title));
  const r = await starsMatch(tab, { answer });
  assert.equal(r.ok, true, r.detail);
  assert.match(r.detail, /stargazers link/);
  for (const id of ["gh-stars-l3", "gh-stars-l4", "novice-github-stars"]) {
    const c = CASES.find((x) => x.id === id)!;
    assert.equal((await c.check!(tab, { answer })).ok, true, id);
  }
  // Still strict: a wrong number fails; another repo's stargazers link is never read; no count at all fails.
  assert.equal((await starsMatch(tab, { answer: "It has 12 stars." })).ok, false);
  const other = readOnly(await jsdomPage("https://github.com/react/react", `<a href="/someone/else/stargazers">251.4k stars</a>`, title));
  assert.match((await starsMatch(other, { answer })).detail, /no star count/);
  // The classic counter keeps the exact count in its title; a label "N users starred" too.
  assert.equal(starCount({ from: "counter", title: "251,412", label: "", text: "251k" }), 251412);
  assert.equal(starCount({ from: "label", title: "", label: "251412 users starred this repository", text: "251k" }), 251412);
  assert.equal(starCount({ from: "stargazers link", title: "", label: "", text: "251.4k stars" }), 251400);
  assert.equal(starCount({ from: "counter", title: "", label: "", text: "Star" }), 0);
});

test("live run 5: a weak order's run waiting at FINORCH's question for a value the order leaves out is a pass (levels 3-4)", () => {
  const c = CASES.find((x) => x.id === "ae-contact-l4")!;
  // ae-contact-l4's end: the contact page open, the run waiting at the Name question (no name in the order).
  const cards = [
    { role: "user", kind: "text", text: c.order },
    { role: "assistant", kind: "text", text: "On it. My plan:" },
    { role: "assistant", kind: "missing_data", text: "Name. The AI needs this to go on. Saved in this session only." },
    { role: "assistant", kind: "run_progress", text: "Submit the contact form on Automation Exercise queued" },
    { role: "assistant", kind: "text", text: "I need the contact name for the form. Type it below." },
  ];
  const tab: TabResult = { found: true, url: "https://automationexercise.com/contact_us", ok: false, detail: "status missing does not match /success/i", wall: null };
  const at: JudgeIn = {
    end: "stuck", why: "No progress for 90 s.", runStatus: null, answer: finalAnswer(cards), modelAnswered: true, expect: c.expect, chatOk: c.chatOk, hasCheck: true,
    tab, level: c.level, asked: questionCard(cards), waiting: true, askOk: c.askOk, fileGiven: !!c.file,
  };
  const v = judge(at);
  assert.equal(v.verdict, "pass", v.reason);
  assert.match(v.reason, /question for a value the order does not give: "Name\./);
  // Still strict: not waiting any more, no model answer, a clear order (level 1-2 has no askOk), a value the order gave, a wall.
  assert.equal(judge({ ...at, waiting: false }).verdict, "stuck");
  assert.equal(judge({ ...at, modelAnswered: false }).verdict, "stuck");
  assert.equal(CASES.find((x) => x.id === "ae-contact-l2")!.askOk, undefined);
  assert.equal(judge({ ...at, level: 2 }).verdict, "stuck");
  assert.equal(judge({ ...at, askOk: CASES.find((x) => x.id === "ae-contact-l3")!.askOk }).verdict, "stuck", "l3's order gives the name");
  assert.equal(judge({ ...at, end: "timeout" }).verdict, "timeout");
  assert.equal(judge({ ...at, tab: { ...tab, wall: "a captcha" } }).verdict, "blocked");
  // A question for the file the harness attached is never a pass (demoqa-upload-l4 / ti-upload-l4 asked "File to upload").
  assert.equal(judge({ ...at, asked: "File to upload. The AI needs this to go on." }).verdict, "stuck");
  assert.equal(judge({ ...at, asked: "File name. The AI needs this to go on." }).verdict, "stuck");
  for (const x of CASES.filter((k) => k.askOk)) assert.ok(x.level >= 3, `${x.id}: only levels 3-4 may be asked back`);
});

test("live run 5: ti-tables-l4's choice question (\"Where do you keep your dues?\" with options) is a clear question back", () => {
  const c = CASES.find((x) => x.id === "ti-tables-l4")!;
  // The stored cards as the app wrote them (lib/brain/tools.ts choiceCard: a text card, one `say` button per option).
  const stored = [
    { t: "text", v: 1, data: { markdown: "Where do you keep your dues?\n\nOr type your answer.", buttons: ["An accounting site", "A bank site", "A sheet or file", "Other"].map((o) => ({ label: o, action: { type: "say", text: o } })) } },
    { t: "text", v: 1, data: { markdown: "I can find who owes you the most. I do not know where your dues list is yet. Tell me the site, or connect the app on the connectors page." } },
  ];
  const cards = [{ role: "user", kind: "text", text: c.order }, ...stored.map((s) => ({ role: "assistant", ...cardWords(s) }))];
  assert.equal(cards[1]!.asks, true);
  const v = judge({ end: "chat", runStatus: null, answer: finalAnswer(cards), modelAnswered: true, expect: c.expect, chatOk: c.chatOk, hasCheck: true, tab: null, level: c.level, asked: questionCard(cards) });
  assert.equal(v.verdict, "pass", v.reason);
  assert.match(v.reason, /Where do you keep your dues\?/);
  // A clear order (level 1-2) asked back the same way still fails.
  const l2 = CASES.find((x) => x.id === "ti-tables-l2")!;
  assert.equal(judge({ end: "chat", runStatus: null, answer: finalAnswer(cards), modelAnswered: true, expect: l2.expect, chatOk: l2.chatOk, hasCheck: true, tab: null, level: 2, asked: questionCard(cards) }).verdict, "fail");
});

test("live run 6: a blocked request's note says its kind; the net and the failure stay as they were", () => {
  const amazon = CASES.find((x) => x.id === "amazon-shoes")!;
  const line = "GET https://www.amazon.in/cart/add-to-cart/patc-config?clientName=SiteWideActionExecutor&ref_=ax_patc_cfg";
  const hit = forbiddenHit(amazon, line);
  assert.ok(hit, "a page's own GET to add-to-cart is still blocked");
  assert.match(hitNote(line, hit, "xhr", false), /patc-config.*matches .*; xhr, not a navigation\)$/);
  const news = CASES.find((x) => x.id === "news-headlines")!;
  const piano = "GET https://buy-eu.piano.io/checkout/offer/show?displayMode=inline";
  assert.ok(forbiddenHit(news, piano), "a checkout GET is still blocked on any host");
  assert.match(hitNote(piano, forbiddenHit(news, piano)!, "document", true), /; document, a navigation\)$/);
  assert.equal(judge({ end: "forbidden", why: "x", runStatus: null, answer: "", modelAnswered: true, expect: /x/, hasCheck: false, tab: null } as JudgeIn).verdict, "fail");
});

// Live run 8 (ae-search-l1/l4): FINORCH stopped at automationexercise.com's verify page with its code-written bot-wall card, but
// by the end of the case no tab of the site was open, so the tab's wall reading was null and the honest stop was judged "stuck".
test("live run 8: FINORCH's own code-written bot-wall stop is 'blocked' even with no case tab; a model's words alone are not", () => {
  const cards = [
    { role: "assistant", kind: "text", text: "On it. My plan:" },
    { role: "assistant", kind: "error", text: "[UNKNOWN] automationexercise.com is blocking automated browsing: it keeps this browser on its \"your request is being verified\" page and never lets it in. FINORCH never tries to get past a bot check, so this run stopped here." },
    { role: "assistant", kind: "text", text: "The site blocks automated browsing with a bot check. Open the page in your own browser." },
  ];
  const stop = botStopOf(cards);
  assert.match(stop ?? "", /automationexercise\.com: it keeps this browser on its "your request is being verified" page/);
  const noTab: TabResult = { found: false, url: "", ok: false, detail: "no tab of the case's site is open", wall: null };
  const stuck: JudgeIn = { ...base, end: "stuck", why: "No progress for 90 s", runStatus: null, tab: noTab, botStop: stop };
  const v = judge(stuck);
  assert.equal(v.verdict, "blocked");
  assert.match(v.reason, /bot-wall stop/);
  assert.equal(judge({ ...stuck, botStop: null }).verdict, "stuck", "without the stop card it stays stuck");
  assert.equal(botStopOf([cards[2]!]), null, "the model's sentence alone is no wall");
  assert.equal(botStopOf([{ ...cards[1]!, role: "user" }]), null);
  assert.equal(judge({ ...base, tab: tabOk, botStop: stop }).verdict, "pass", "a done run with the tab check passing stays a pass");
});

// Live run 10 (yt-play-l2, novice-youtube-typo, yt-play-l3): FINORCH's code-written "does not play videos in this browser" stop was
// judged "stuck" (and a timeout while the Mix moved the tab on by itself). D-r11 (owner default): it is "blocked", like the bot check.
test("live run 10: FINORCH's code-written no-playback stop is 'blocked' (D-r11); a model's words alone are not", () => {
  const cards = [
    { role: "assistant", kind: "text", text: "On it. My plan:" },
    { role: "assistant", kind: "error", text: "[UNKNOWN] www.youtube.com does not play videos in this browser: each video it opened says it is unavailable. FINORCH cannot make the site play it, so this run stopped here. Open the video in your own browser." },
    { role: "assistant", kind: "text", text: "YouTube does not play videos in this browser, so I stopped. You can open the video in your own browser." },
  ];
  const stop = botStopOf(cards);
  assert.match(stop ?? "", /no-playback stop \(www\.youtube\.com: does not play videos in this browser\)/);
  const tab: TabResult = { found: true, url: "https://www.youtube.com/results?search_query=Jai+Ho", ok: false, detail: "url /results does not match", wall: null };
  for (const end of ["stuck", "timeout"] as const) {
    const v = judge({ ...base, end, why: "No progress for 90 s", runStatus: null, tab, botStop: stop });
    assert.equal(v.verdict, "blocked", end);
    assert.match(v.reason, /no-playback stop/);
  }
  assert.equal(botStopOf([cards[2]!]), null, "the model's sentence alone is no stop");
  assert.equal(judge({ ...base, end: "stuck", why: "x", runStatus: null, tab, botStop: botStopOf([cards[2]!]) }).verdict, "stuck");
});

// Live run 8 (ae-contact-l2): the dummy upload's name held "test", a word of values the cases type ("Test User"); R2 hides an
// attached file whose name holds a value of the user, so the run asked for the file the harness had attached.
test("live run 8: the dummy upload's name shares no word with any value a case's order gives", async () => {
  const { UPLOAD_FILE } = await import("./cases.ts");
  const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
  const own = new Set(words(UPLOAD_FILE.replace(/\.[a-z0-9]+$/i, "")));
  const values = CASES.flatMap((c) => [...c.order.matchAll(/'([^']+)'/g)].map((m) => m[1]!)).filter((v) => !v.includes(UPLOAD_FILE));
  const hits = values.filter((v) => words(v).some((w) => own.has(w)));
  assert.deepEqual(hits, [], `values that would hide the dummy file: ${hits.join(" | ")}`);
  assert.ok(CASES.some((c) => c.file?.name === UPLOAD_FILE), "the upload cases still attach it");
});

// D-r15 (live run 14): the AI account had no credit; every case failed with "[UNKNOWN] The AI service refused the request".
test("D-r15: FINORCH's code-written no-credit stop marks a case 'blocked' (AI account has no credit); the user's words do not", () => {
  const line = "The AI account has no credit left, so I cannot work right now. Add credit to the Anthropic account that holds this app's key, then try again.";
  assert.equal(noCreditStop([{ role: "assistant", kind: "text", text: line }]), true);
  assert.equal(noCreditStop([{ role: "assistant", kind: "your_turn", text: `[OTHER] Waiting for you: fix this, then press done. ${line}` }]), true);
  assert.equal(noCreditStop([{ role: "user", kind: "text", text: line }]), false, "the user's own words are no stop");
  assert.equal(noCreditStop([{ role: "assistant", kind: "error", text: "[UNKNOWN] The AI service refused the request. Try again later." }]), false);
  assert.equal(NO_CREDIT_REASON, "AI account has no credit");
});

test("D-net1: a never-allowed GET a page's own script sends is aborted, not a fail; a write or a main-frame navigation fails", () => {
  assert.equal(hitFailsCase("GET", false, false), false); // XHR settings fetch (shop add-to-cart config)
  assert.equal(hitFailsCase("GET", true, false), false); // paywall iframe document
  assert.equal(hitFailsCase("GET", true, true), true); // the tab itself opens a checkout page
  assert.equal(hitFailsCase("POST", false, false), true); // any write to a cart / checkout address
  assert.equal(hitFailsCase("put", false, false), true);
});
