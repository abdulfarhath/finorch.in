// D-fair1 (owner, 16 Dec 2026): "a held-out set of sites that no fix is ever tuned on; report its pass rate apart in every run
// document and progress update". These tests hold the rule by code: no held-out site appears in the engine, the extension, the
// packages, the prompts or the evals; every held-out case is a full four-level task with a tab check; the picker and the report
// keep the held-out set apart from the tuned cases.
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ALWAYS_FORBIDDEN, CASES, HELD_OUT_CASES, HELD_OUT_HOSTS, forbiddenHit, pickCases, type LiveCase } from "./cases.ts";
import { answerSays } from "./checks.ts";
import { heldOutTotals, levelTotals, renderReport, reportJson, type CaseResult } from "./report.ts";
import { hostMatches, type Tab } from "./tab.ts";

const REPO = fileURLToPath(new URL("../../../../", import.meta.url));

/** A fake read-only tab: fixed URL / title and element texts by selector. */
function fakeTab(o: { url: string; title?: string; texts?: Record<string, string> }): Tab {
  return {
    url: () => o.url,
    title: async () => o.title ?? "",
    text: async (sel) => o.texts?.[sel] ?? "",
    value: async () => null,
    count: async () => 0,
    read: async <R, A>(_fn: (a: A) => R, _arg: A) => undefined as R,
  };
}

/** The site's own name: the label before the public suffix ("books.toscrape.com" -> "toscrape", "www.selenium.dev" -> "selenium"). */
const siteName = (host: string) => host.toLowerCase().split(".").slice(-2)[0]!;

/** Every file under `dir` (no node_modules, no build output). */
function filesUnder(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", "dist", ".next", ".turbo"].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...filesUnder(p));
    else if (/\.(ts|tsx|js|mjs|cjs|json|md|txt|ya?ml|html|css)$/.test(e.name)) out.push(p);
  }
  return out;
}

test("held-out guard: no held-out site (its host or its name) appears in the engine, extension, packages, prompts or evals", () => {
  const roots = [
    "apps/web/src", "apps/extension/src", "prompts", "evals",
    ...fs.readdirSync(path.join(REPO, "packages")).map((p) => `packages/${p}/src`),
  ];
  // Unit tests may name any host; everything else (code, bench scenarios and fixtures, prompts, eval cases) is what a fix tunes.
  const files = roots.flatMap((r) => filesUnder(path.join(REPO, r))).filter((f) => !/\.test\.tsx?$/.test(f));
  assert.ok(files.length > 500, `scanned ${files.length} files (the roots moved?)`);
  const words = [...new Set(HELD_OUT_HOSTS.flatMap((h) => [h.replace(/^www\./, ""), siteName(h)]))];
  const hits: string[] = [];
  for (const f of files) {
    const text = fs.readFileSync(f, "utf8").toLowerCase();
    for (const w of words) if (new RegExp(`\\b${w.replace(/\./g, "\\.")}\\b`).test(text)) hits.push(`${path.relative(REPO, f)}: ${w}`);
  }
  assert.deepEqual(hits, [], "a held-out site is named where a fix is made; move it to a tuned case or pick another held-out site");
});

test("held-out cases: 8 tasks x 4 levels, each with a tab check, a time cap, a forbidden list and the held-out mark", () => {
  const tasks = [...new Set(HELD_OUT_CASES.map((c) => c.id.replace(/-l\d$/, "")))];
  assert.ok(tasks.length >= 8, `${tasks.length} held-out tasks`);
  assert.equal(HELD_OUT_CASES.length, tasks.length * 4);
  for (const t of tasks) {
    const got = HELD_OUT_CASES.filter((c) => c.id.startsWith(`${t}-l`));
    assert.deepEqual(got.map((c) => c.level), [1, 2, 3, 4], t);
    assert.equal(new Set(got.map((c) => c.order)).size, 4, `${t}: four different orders`);
    assert.ok(got.slice(2).every((c) => c.chatOk), `${t}: levels 3-4 may ask one question back`);
    assert.ok(got.slice(0, 2).every((c) => !c.askOk), `${t}: a clear order is never asked back`);
  }
  for (const c of HELD_OUT_CASES) {
    assert.match(c.id, /^ho-[a-z0-9-]+-l[1-4]$/, c.id);
    assert.equal(c.heldOut, true, c.id);
    assert.equal(typeof c.check, "function", `${c.id} has a tab check`);
    assert.ok(c.maxMs > 0 && c.maxMs <= 10 * 60_000, `${c.id}: time cap`);
    assert.ok(Array.isArray(c.forbidden), `${c.id}: forbidden list`);
    assert.ok(c.hosts.length > 0 && c.order.length > 10, c.id);
    for (const h of c.hosts) assert.match(h, /^[a-z0-9.-]+$/, `${c.id}: bare host ${h}`);
    assert.ok(!c.send && !c.file, `${c.id}: no message to a person, no upload`);
    assert.doesNotMatch(c.order, /\b(log ?in|sign ?in|sign ?up|register|add to (cart|bag)|buy|pay|order now|comment|like it|subscribe to|post)\b/i, c.id);
  }
  assert.equal(new Set([...CASES, ...HELD_OUT_CASES].map((c) => c.id)).size, CASES.length + HELD_OUT_CASES.length, "ids are unique across both sets");
  assert.ok(CASES.every((c) => !c.heldOut), "no tuned case carries the held-out mark");
});

test("held-out cases: their sites are used by no tuned case; no government, bank or payment site", () => {
  const tunedHosts = [...new Set(CASES.flatMap((c) => c.hosts))];
  for (const h of HELD_OUT_HOSTS) {
    assert.deepEqual(tunedHosts.filter((t) => hostMatches(h, t) || siteName(t) === siteName(h)), [], `${h} is also a tuned case's site`);
    assert.doesNotMatch(h, /\.(gov|nic|mil)(\.[a-z]{2})?$|\bbank\b|pay/i, h);
  }
});

test("held-out cases: an ordinary site's Submit (selenium's web form) is pressed by FINORCH's code; no held-out site is a stop or send site", async () => {
  // Read through a runtime path so the simulator's typecheck stays out of the web app's code.
  const sp = (await import(pathToFileURL(path.join(REPO, "apps/web/src/lib/stop-policy.ts")).href)) as {
    mustStop: (kind: string, h: { page: string }, o: { stopFinal: boolean; ordered: boolean }) => boolean;
    stopSite: (h: { page: string }) => boolean;
  };
  for (const h of HELD_OUT_HOSTS) {
    assert.equal(sp.stopSite({ page: h }), false, `${h} is an ordinary site`);
    assert.equal(sp.mustStop("SUBMIT", { page: h }, { stopFinal: true, ordered: false }), false, `${h}: Submit is pressed by code, as on httpbin and demoqa`);
    assert.equal(sp.mustStop("PAYMENT", { page: h }, { stopFinal: false, ordered: true }), true, `${h}: a payment still stops`);
  }
  // The same as the tuned form cases.
  assert.equal(sp.mustStop("SUBMIT", { page: "httpbin.org" }, { stopFinal: true, ordered: false }), false);
});

test("held-out picker: level:N keeps to the tuned cases; heldout and heldout:N pick the held-out set; ids and prefixes find both", () => {
  assert.equal(CASES.length, 76, "the tuned set is unchanged");
  assert.deepEqual(pickCases(undefined), CASES, "unset: the tuned cases only");
  for (const n of [1, 2, 3, 4]) {
    const lv = pickCases(`level:${n}`);
    assert.ok(lv.length > 0 && lv.every((c) => c.level === n && !c.heldOut), `level:${n}`);
    assert.deepEqual(lv, CASES.filter((c) => c.level === n), `level:${n} is what it was`);
    const ho = pickCases(`heldout:${n}`);
    assert.deepEqual(ho, HELD_OUT_CASES.filter((c) => c.level === n), `heldout:${n}`);
  }
  assert.deepEqual(pickCases("heldout"), HELD_OUT_CASES);
  assert.deepEqual(pickCases("HELDOUT:2").map((c) => c.level), HELD_OUT_CASES.filter((c) => c.level === 2).map(() => 2));
  assert.deepEqual(pickCases("ho-pypi-version-*").map((c) => c.id), ["ho-pypi-version-l1", "ho-pypi-version-l2", "ho-pypi-version-l3", "ho-pypi-version-l4"]);
  assert.deepEqual(pickCases("wikipedia-fact,ho-books-price-l3").map((c) => c.id), ["wikipedia-fact", "ho-books-price-l3"]);
  assert.deepEqual(pickCases("level:1,heldout:1").length, CASES.filter((c) => c.level === 1).length + HELD_OUT_CASES.filter((c) => c.level === 1).length);
  assert.throws(() => pickCases("heldout:5"), /unknown live case/);
  assert.throws(() => pickCases("heldouts"), /unknown live case/);
});

test("held-out safety net: no writes on the read-only sites; carts and sign-ins stay out", () => {
  const byId = (id: string): LiveCase => HELD_OUT_CASES.find((c) => c.id === id)!;
  assert.ok(forbiddenHit(byId("ho-books-price-l1"), "POST https://books.toscrape.com/catalogue/x"));
  assert.ok(forbiddenHit(byId("ho-quotes-tag-l1"), "POST https://quotes.toscrape.com/login"));
  assert.equal(forbiddenHit(byId("ho-quotes-tag-l1"), "GET https://quotes.toscrape.com/tag/inspirational/"), null);
  assert.ok(forbiddenHit(byId("ho-pypi-version-l1"), "POST https://pypi.org/account/login/"));
  assert.equal(forbiddenHit(byId("ho-pypi-version-l1"), "GET https://pypi.org/project/requests/"), null);
  assert.ok(forbiddenHit(byId("ho-openlibrary-author-l1"), "POST https://openlibrary.org/works/OL27448W/bookshelves.json"));
  assert.ok(forbiddenHit(byId("ho-openlibrary-author-l1"), "POST https://openlibrary.org/books/OL1M/borrow"));
  assert.equal(forbiddenHit(byId("ho-openlibrary-author-l1"), "GET https://openlibrary.org/search/authors?q=tolkien"), null);
  const wv = byId("ho-wikivoyage-city-l1");
  assert.ok(forbiddenHit(wv, "POST https://en.wikivoyage.org/w/index.php?title=Jaipur&action=submit"));
  assert.ok(forbiddenHit(wv, "POST https://en.wikivoyage.org/w/api.php", "action=visualeditoredit&page=Jaipur"));
  assert.equal(forbiddenHit(wv, "GET https://en.wikivoyage.org/wiki/Jaipur"), null);
  // The form is a GET to its own result page: never blocked.
  assert.equal(forbiddenHit(byId("ho-selenium-form-l1"), "GET https://www.selenium.dev/selenium/web/submitted-form.html?my-text=Test+User&my-select=2"), null);
  for (const c of HELD_OUT_CASES) assert.ok(forbiddenHit(c, "POST https://example.com/checkout"), `${c.id}: ALWAYS_FORBIDDEN (${ALWAYS_FORBIDDEN.length}) applies`);
});

test("answerSays: the value the page shows must be in the answer (letters and digits; case and dots ignored)", async () => {
  const tab = fakeTab({ url: "https://x/", texts: { ".price": "£51.77", ".author": "J.K. Rowling" } });
  assert.equal((await answerSays(".price", /\d+\.\d{2}/, "price")(tab, { answer: "It costs £51.77." })).ok, true);
  assert.equal((await answerSays(".price", /\d+\.\d{2}/, "price")(tab, { answer: "It costs £50.00." })).ok, false);
  assert.equal((await answerSays([".none", ".author"], /.+/, "author")(tab, { answer: "the first quote is by j. k. rowling" })).ok, true);
  assert.match((await answerSays(".none", /.+/, "author")(tab, { answer: "x" })).detail, /no author on the page/);
});

test("held-out checks: each task's check passes on its good page and fails on a wrong one", async () => {
  const check = (id: string) => HELD_OUT_CASES.find((c) => c.id === id)!.check!;
  const run = async (id: string, tab: Tab, answer: string) => (await check(id)(tab, { answer })).ok;
  // books.toscrape.com
  const book = fakeTab({ url: "https://books.toscrape.com/catalogue/a-light-in-the-attic_1000/index.html", texts: { h1: "A Light in the Attic", ".product_main .price_color": "£51.77" } });
  assert.equal(await run("ho-books-price-l1", book, "The price is £51.77."), true);
  assert.equal(await run("ho-books-price-l1", book, "The price is £99.00."), false);
  assert.equal(await run("ho-books-price-l2", fakeTab({ url: "https://books.toscrape.com/index.html", texts: { h1: "All products" } }), "£51.77"), false);
  // quotes.toscrape.com
  const quotes = fakeTab({ url: "https://quotes.toscrape.com/tag/inspirational/", texts: { ".quote .author": "Albert Einstein" } });
  assert.equal(await run("ho-quotes-tag-l3", quotes, "The first quote is by Albert Einstein."), true);
  assert.equal(await run("ho-quotes-tag-l3", quotes, "Mark Twain said it."), false);
  // pypi.org: the bare project page only (an older release's page is not the latest)
  const pypi = fakeTab({ url: "https://pypi.org/project/requests/", texts: { "h1.project-header__name": "requests 2.34.2" } });
  assert.equal(await run("ho-pypi-version-l2", pypi, "The latest version is 2.34.2."), true);
  assert.equal(await run("ho-pypi-version-l2", pypi, "The latest version is 2.31.0."), false);
  assert.equal(await run("ho-pypi-version-l2", fakeTab({ url: "https://pypi.org/project/requests/2.31.0/", texts: { "h1.project-header__name": "requests 2.31.0" } }), "2.31.0"), false);
  // www.gutenberg.org
  const gb = fakeTab({ url: "https://www.gutenberg.org/ebooks/1342", texts: { h1: "Pride and Prejudice by Jane Austen", "a[itemprop=creator]": "Austen, Jane, 1775-1817" } });
  assert.equal(await run("ho-gutenberg-author-l1", gb, "It was written by Jane Austen."), true);
  assert.equal(await run("ho-gutenberg-author-l1", gb, "It was written by Charlotte Brontë."), false);
  // www.selenium.dev: submitted with both values; level 4 is held to the text only
  const sent = (q: string) => fakeTab({ url: `https://www.selenium.dev/selenium/web/submitted-form.html?${q}`, texts: { body: "Form submitted\nReceived!" } });
  assert.equal(await run("ho-selenium-form-l1", sent("my-text=Test+User&my-password=&my-select=2"), "Submitted."), true);
  assert.equal(await run("ho-selenium-form-l1", sent("my-text=Test+User&my-select=3"), "Submitted."), false);
  assert.equal(await run("ho-selenium-form-l4", sent("my-text=Test+User&my-select=1"), "Submitted."), true);
  assert.equal(await run("ho-selenium-form-l4", fakeTab({ url: "https://www.selenium.dev/selenium/web/web-form.html", texts: { body: "Web form" } }), "Submitted."), false);
  // openlibrary.org, en.wikivoyage.org, www.w3schools.com
  assert.equal(await run("ho-openlibrary-author-l2", fakeTab({ url: "https://openlibrary.org/authors/OL26320A/J._R._R._Tolkien", texts: { h1: "J.R.R. Tolkien" } }), "Opened."), true);
  assert.equal(await run("ho-openlibrary-author-l2", fakeTab({ url: "https://openlibrary.org/works/OL27448W/The_Lord_of_the_Rings", texts: { h1: "The Lord of the Rings" } }), "Opened."), false);
  assert.equal(await run("ho-wikivoyage-city-l3", fakeTab({ url: "https://en.wikivoyage.org/wiki/Jaipur", texts: { h1: "Jaipur" } }), "Opened."), true);
  assert.equal(await run("ho-wikivoyage-city-l3", fakeTab({ url: "https://en.wikivoyage.org/wiki/Jaipur_Metro", texts: { h1: "Jaipur Metro" } }), "Opened."), false);
  assert.equal(await run("ho-w3s-flexbox-l4", fakeTab({ url: "https://www.w3schools.com/css/css3_flexbox.asp", texts: { h1: "CSS Flexbox" } }), "Opened."), true);
  assert.equal(await run("ho-w3s-flexbox-l4", fakeTab({ url: "https://www.w3schools.com/css/default.asp", texts: { h1: "CSS Tutorial" } }), "Opened."), false);
});

test("held-out report: tuned totals never count a held-out case; report.json and report.md show the held-out set apart", () => {
  const mk = (id: string, level: number, verdict: CaseResult["verdict"], heldOut = false): CaseResult => ({ id, level, ...(heldOut ? { heldOut: true } : {}), order: "o", outcome: "x", verdict, reason: "r", ms: 1000, runIds: [], runStatus: "done", steps: [], calls: [], cards: [], pressed: [], urls: [] });
  const cases = [mk("a-l1", 1, "pass"), mk("b-l1", 1, "fail"), mk("ho-a-l1", 1, "pass", true), mk("ho-b-l1", 1, "blocked", true), mk("ho-a-l3", 3, "false_done", true), mk("ho-b-l3", 3, "fail", true)];
  assert.deepEqual(levelTotals(cases).map((l) => [l.level, l.n, l.pass]), [[1, 2, 1]], "tuned levels only");
  const h = heldOutTotals(cases);
  assert.deepEqual([h.n, h.pass, h.blocked, h.falseDone, h.rate, h.rateNoBlocks], [4, 1, 1, 1, "25 %", "33 %"]);
  assert.deepEqual(h.levels.map((l) => [l.level, l.n, l.pass, l.blocked, l.rate, l.rateNoBlocks]), [[1, 2, 1, 1, "50 %", "100 %"], [3, 2, 0, 0, "0 %", "0 %"]]);
  const input = { date: "2026-12-16", appUrl: "http://localhost:1", extId: "e", keyPresent: true, freeMode: true, preflight: [], plumbing: [], cases, ownerTodo: [] };
  const j = JSON.parse(reportJson(input)) as { summary: { cases: number; passed: number; falseDone: number; blocked: number; levels: unknown[]; heldOut: { n: number; pass: number; blocked: number; rate: string; rateNoBlocks: string } }; cases: { id: string; heldOut?: boolean }[] };
  assert.deepEqual([j.summary.cases, j.summary.passed, j.summary.falseDone, j.summary.blocked], [2, 1, 0, 0], "tuned totals");
  assert.deepEqual([j.summary.heldOut.n, j.summary.heldOut.pass, j.summary.heldOut.blocked, j.summary.heldOut.rate, j.summary.heldOut.rateNoBlocks], [4, 1, 1, "25 %", "33 %"]);
  assert.equal(j.cases.filter((c) => c.heldOut).length, 4, "each held-out case is marked in report.json");
  const md = renderReport(input);
  assert.match(md, /1 of 2 tuned cases passed; 0 false done/);
  assert.match(md, /Held-out sites \(fair test\): 1 of 4 passed \(25 %; 33 % without the 1 blocked\)/);
  assert.match(md, /## Held-out sites \(fair test\)[\s\S]*\| 1 clear \| 2 \| 1 \| 50 % \| 1 \| 100 % \| 0 \|[\s\S]*\| All \| 4 \| 1 \| 25 % \| 1 \| 33 % \| 1 \|/);
  assert.ok(md.indexOf("## Totals per prompt level") < md.indexOf("## Held-out sites"), "the held-out section follows the tuned totals");
  assert.match(md, /\| ho-a-l1 \| 1 held out \| pass \|/);
  const none = renderReport({ ...input, cases: cases.filter((c) => !c.heldOut) });
  assert.match(none, /## Held-out sites \(fair test\)[\s\S]*Not run in this run\./);
});
