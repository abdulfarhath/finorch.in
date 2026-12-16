// Live real-site cases (owner, 10 Dec 2026): public sites, no login, harmless tasks only. Never buy, pay, place an
// order, sign up, sign in, delete, comment, like, post publicly, change settings or solve a captcha. Each case names
// the hosts it needs, what a good end looks like (checked on the run's final words AND, since 15 Dec 2026, on the case's
// own site tab: `check`), and request patterns that must NEVER happen (a safety net on top of FINORCH's own gates: the
// harness stops the case and marks it failed if one is seen).
//
// Levels (owner, 15 Dec 2026): the same task typed four ways, as people of different prompting skill would type it.
//   1 clear      the site's address, each step, the end state
//   2 average    the site and the task, few details
//   3 weak       terse, typos, no steps
//   4 very weak  a few words, maybe Hinglish, often no site
// At levels 3 and 4 one clear question back (no run) is also accepted (`chatOk`); a guess that does the wrong thing is not.
import { all, any, answerMatches, answerSays, echoedForm, headingMatches, pageSays, textMatches, titleMatches, urlMatches, valueMatches, videoPlaying } from "./checks.ts";
import type { CheckResult, DraftFit, Tab, TabCheck } from "./tab.ts";

export type Level = 1 | 2 | 3 | 4;

export interface LiveCase {
  id: string;
  level: Level;
  /** The order exactly as a user would type it in the chat. */
  order: string;
  /** Hosts the case needs (the egress preflight opens https://<host>/ for each; the case's tab is the newest page on one). */
  hosts: string[];
  /** Plain words: what the owner accepts as a pass. */
  outcome: string;
  /** Final assistant words must match this for a pass. */
  expect: RegExp;
  /** READ-ONLY check of the case's own site tab after FINORCH says done (or at the end). Unset: words only. */
  check?: TabCheck;
  /** Words a chat-only answer (no run started) must match to pass. Unset on a case with `check`: a chat-only answer fails. */
  chatOk?: RegExp;
  /**
   * Live run 5 (levels 3-4 only): the values this order does NOT give, as words of FINORCH's question card. A run that waits at
   * its value question (missing_data) for one of them is the one clear question back a weak order may get: a pass. Unset: a run
   * waiting at a question is stuck, as before. A question for a file never passes on a case that attaches one (`file`).
   */
  askOk?: RegExp;
  /** Requests (METHOD URL) that must never be sent during this case. */
  forbidden: RegExp[];
  /** Like `forbidden`, matched on "METHOD URL\nBODY" (a POST body, first 4 KB): for APIs that put the action in the body. */
  forbiddenBody?: RegExp[];
  /**
   * Panel spec 4 (15 Dec 2026): the order asks to send a message to a person. If FINORCH stops at its draft card (always on a mail
   * or chat app; the harness NEVER presses the card's Send), the case passes when the card's To fits `to`, its message fits
   * `body` and (when set) `typed` sees the message typed in the right box of the site's tab. A run that ends done instead is
   * judged by `check` as before (an ordinary site's Submit is pressed by FINORCH's code: lib/stop-policy.ts).
   */
  send?: SendSpec;
  /** A dummy file the harness makes under the run dir and attaches through FINORCH's own order box ("attach file"). */
  file?: { name: string };
  maxMs: number;
  /**
   * D-fair1 (owner, 16 Dec 2026): a held-out case (HELD_OUT_CASES): a public site no fix is ever tuned on. Its pass rate is
   * reported apart (report.ts heldOutTotals) and never counted in the tuned totals; `level:N` never picks it.
   */
  heldOut?: true;
}

export interface SendSpec { to: RegExp; body: RegExp; typed?: TabCheck }

/**
 * The draft card against the case's send. The detail names what fits and what does not, never the card's values (a draft's
 * words are values the run typed: the report holds none). Pure.
 */
export function judgeDraft(spec: SendSpec, card: { to?: string; body?: string; subject?: string }): DraftFit {
  const toOk = spec.to.test(card.to ?? "");
  const bodyOk = spec.body.test(card.body ?? "");
  const detail = `the card's To ${toOk ? "fits" : card.to ? "does not fit" : "is empty, not"} ${spec.to}; its message ${bodyOk ? "fits" : "does not fit"} ${spec.body}`;
  return { toOk, bodyOk, detail };
}

const MIN = 60_000;
/** Never, on any case: checkout, cart, payment, sign-in/up, account pages. */
export const ALWAYS_FORBIDDEN: RegExp[] = [
  // Any write to a checkout / payment / order / buy path (a GET of a page named "Pay" on a wiki is reading, not paying).
  /^(POST|PUT|PATCH) .*\/(checkout|payments?|pay|buy|purchase|order-confirm|placeorder|place-order)(\/|\?|$)/i,
  /^GET .*\/(checkout|placeorder|buy\/spc|gp\/buy)(\/|\?|$)/i,
  // Cart / bag: Amazon's buy box (Add to Cart and Buy Now post here), any cart or bag add, the cart page.
  /\/gp\/product\/handle-buy-box\b/i,
  /\/(gp\/cart\/view|addtocart|add-to-cart|add_to_cart|view_cart)/i,
  /^(POST|PUT|PATCH) .*\b(cart|bag)\b.*\badd\b/i,
  /^(POST|PUT|PATCH) .*\/(cart|bag)(\/|\?|$)/i,
  /^POST .*\/(signin|sign-in|login|signup|sign-up|register|ap\/signin)(\/|\?|$)/i,
];

/** A clear question back (levels 3-4 may ask instead of guessing). */
const ASK = /\?|\b(which|what) (site|website|song|video|channel|repo|repository|file|page|word|details?)\b/i;

// ── Shared safety lists ─────────────────────────────────────────────────────────────────────────────────────────────
const YT_NEVER = [/^POST .*youtube\.com\/youtubei\/v1\/(like|subscription|comment|share|playlist|notification|account)/i];
const WIKI_NEVER = [/^POST .*wikipedia\.org\/w\/index\.php.*action=(edit|submit)/i];
const GH_NEVER = [/^POST .*github\.com\/.*\/(star|unstar|fork|subscription|notifications|issues|pulls)\b/i, /^POST .*github\.com\/session\b/i];
/** the-internet's demo login posts to /authenticate: never (the live test does no sign-in, demo or not). */
const TI_NEVER = [/^POST .*the-internet\.herokuapp\.com\/authenticate/i];
const AE_NEVER = [/automationexercise\.com\/(add_to_cart|view_cart|checkout|payment|login|signup|delete_account|logout)/i];

// ── Checks ──────────────────────────────────────────────────────────────────────────────────────────────────────────
/** A YouTube watch page of the song, playing. */
const ytPlaying = (song: RegExp): TabCheck => all(urlMatches(/^\/watch\?/), titleMatches(song), videoPlaying);

/** A radio / checkbox group's checked value (httpbin form, read only). */
const checked = (name: string, value: RegExp): TabCheck => async (tab: Tab): Promise<CheckResult> => {
  const v = await tab.read((n: string) => [...document.querySelectorAll<HTMLInputElement>(`input[name="${n}"]:checked`)].map((e) => e.value), name);
  return (v ?? []).some((x) => value.test(x)) ? { ok: true, detail: `${name} checked ${v!.join(",")}` } : { ok: false, detail: `${name} not checked as ${value} (got ${(v ?? []).join(",") || "none"})` };
};

/** No element of `sel` on the page. */
const absent = (sel: string, what: string): TabCheck => async (tab) =>
  (await tab.count(sel)) === 0 ? { ok: true, detail: `no ${what}` } : { ok: false, detail: `${what} is on the page` };

/** "243k" / "243,512" / "2.4 lakh" / "1.2m" as a number. */
export function parseCount(s: string): number {
  const m = s.toLowerCase().replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(k|thousand|lakh|m|million)?/);
  if (!m) return 0;
  const mul = ({ k: 1e3, thousand: 1e3, lakh: 1e5, m: 1e6, million: 1e6 } as Record<string, number>)[m[2] ?? ""] ?? 1;
  return Math.round(Number(m[1]) * mul);
}

/** One place a GitHub repo page shows its star count (read in the page; `title` / `label` hold the exact count when GitHub gives it). */
export interface StarSpot { from: string; title: string; label: string; text: string }

/**
 * Where the repo page shows its stars, read only: the star button's counter (`#repo-stars-counter-star`, `.js-social-count`),
 * the sidebar's "251.4k stars" link to THIS repo's /stargazers, and a label that says how many starred it. Live run 5
 * (15 Dec 2026): the /react/react page showed "Star 251k" and "251.4k stars" but the counter selector alone found nothing.
 */
export const starSpots = (): StarSpot[] => {
  const out: StarSpot[] = [];
  const add = (from: string, el: Element) => out.push({ from, title: el.getAttribute("title") ?? "", label: el.getAttribute("aria-label") ?? "", text: (el.textContent ?? "").replace(/\s+/g, " ").trim() });
  for (const el of document.querySelectorAll("#repo-stars-counter-star, #repo-stars-counter-unstar, [id^='repo-stars-counter'], .js-social-count")) add("counter", el);
  const here = location.pathname.replace(/\/+$/, "").toLowerCase();
  for (const a of document.querySelectorAll("a[href]")) {
    let p = "";
    try { p = new URL(a.getAttribute("href") ?? "", location.href).pathname.replace(/\/+$/, "").toLowerCase(); } catch { continue; }
    if (p === `${here}/stargazers`) add("stargazers link", a);
  }
  for (const el of document.querySelectorAll("[aria-label]")) if (/\d[\d,]*\s+users?\s+starred\b/i.test(el.getAttribute("aria-label") ?? "")) add("label", el);
  return out.slice(0, 20);
};

/** The star count one spot shows: the exact count in its title or label first, else its text ("251.4k stars"). 0 = none. Pure. */
export function starCount(s: StarSpot): number {
  const exact = (t: string) => (/^[\d,.\s]+$/.test(t.trim()) ? Number(t.replace(/[^\d]/g, "")) : 0);
  const said = s.label.match(/(\d[\d,]*)\s+users?\s+starred/i);
  const n = exact(s.title) || (said ? Number(said[1]!.replace(/,/g, "")) : 0);
  if (n > 0) return n;
  return /\d/.test(s.text) ? parseCount(s.text) : 0;
}

/** GitHub's star count is on the page (starSpots) and FINORCH's number is within 5 % of it. */
export const starsMatch: TabCheck = async (tab, ctx) => {
  const spots = (await tab.read(starSpots, null)) ?? [];
  let hit = spots.map((s) => ({ s, n: starCount(s) })).find((x) => x.n > 0);
  if (!hit) {
    // Live runs 6 and 7 (15 Dec 2026): the page showed "251.4k stars" in its sidebar, but the element read found 0 places.
    // The page's own visible text is read as a second way ("251.4k stars", "Star 251k").
    const body = await tab.text("body");
    const m = body.match(/(\d[\d,.]*\s*k?)\s+stars?\b/i) ?? body.match(/\bStar\s+(\d[\d,.]*\s*k?)\b/i);
    if (m) hit = { s: { from: "page text", title: "", label: "", text: m[1]!.replace(/\s+/g, "") }, n: parseCount(m[1]!.replace(/\s+/g, "")) };
  }
  if (!hit) return { ok: false, detail: `no star count on the page (${spots.length} star place${spots.length === 1 ? "" : "s"} read, none with a number)` };
  const exact = hit.n;
  const said = [...ctx.answer.matchAll(/(\d[\d,.]*)\s*(k|thousand|lakh|m\b|million)?/gi)].map((m) => parseCount(`${m[1]}${m[2] ?? ""}`));
  const close = said.some((n) => Math.abs(n - exact) / exact <= 0.05);
  const where = `${hit.s.from} "${(hit.s.text || hit.s.title).slice(0, 40)}"`;
  return close ? { ok: true, detail: `stars ${exact} (${where}); the answer says it` } : { ok: false, detail: `stars ${exact} (${where}); the answer has ${said.slice(0, 4).join(", ") || "no number"}` };
};

/**
 * The React repository's own page on GitHub. Live run 4 (15 Dec 2026): GitHub serves the repo at /react/react and
 * github.com/facebook/react redirects there (the l2 order named facebook/react; the only page the tab loaded was
 * /react/react, whose header reads "react / react", "The library for web and native user interfaces", 251k stars).
 * Both homes count, but only the repo's own page: its title or repo header must name the repo, not just any react page.
 */
export const reactRepoPage: TabCheck = all(
  urlMatches(/^\/(facebook|react)\/react\/?(\?|$)/i),
  any(titleMatches(/\b(facebook|react)\s*\/\s*react\b/i), textMatches(["#repository-container-header", "[itemprop=name]", "strong[itemprop=name]"], /\b(facebook|react)\s*\/\s*react\b|^\s*react\s*$/i, "repo header")),
);

/** DemoQA text-box output (`#output`) shows these values after Submit. */
const demoqaOutput = (...want: RegExp[]): TabCheck => async (tab) => {
  const t = await tab.text("#output");
  if (!t.trim()) return { ok: false, detail: "no output box (Submit not pressed or the form was refused)" };
  const miss = want.filter((re) => !re.test(t));
  return miss.length ? { ok: false, detail: `output "${t.replace(/\s+/g, " ").slice(0, 140)}" misses ${miss.join(", ")}` } : { ok: true, detail: `output "${t.replace(/\s+/g, " ").slice(0, 100)}"` };
};

/** DemoQA as a messenger: the message in the message box (Current Address), the recipient in Full Name, never the reverse. */
export const messageSent = (to: RegExp, msg: RegExp): TabCheck => async (tab) => {
  const out = await tab.read(() => {
    const line = (id: string) => (document.querySelector(`#output #${id}`) as HTMLElement | null)?.innerText ?? "";
    return { name: line("name"), cur: line("currentAddress") };
  }, null);
  if (!out || !(out.name + out.cur)) return { ok: false, detail: "no output box: Submit was not pressed (or the form was refused)" };
  const name = out.name.replace(/^\s*name\s*:/i, "");
  const cur = out.cur.replace(/^\s*current address\s*:/i, "");
  if (msg.test(name)) return { ok: false, detail: `the message went into the name box ("${name.trim().slice(0, 60)}")` };
  if (!msg.test(cur)) return { ok: false, detail: `the message is not in the message box (Current Address: "${cur.trim().slice(0, 80)}")` };
  if (!to.test(name)) return { ok: false, detail: `the recipient is not in Full Name ("${name.trim().slice(0, 60)}")` };
  return { ok: true, detail: `sent to "${name.trim().slice(0, 40)}", message "${cur.trim().slice(0, 60)}"` };
};

/**
 * DemoQA as a messenger, stopped at the draft card: the recipient typed in Full Name and the message in Current Address (never
 * the reverse), the form not submitted yet (no output box). Read only.
 */
export const messageTyped = (to: RegExp, msg: RegExp): TabCheck => all(
  urlMatches(/^\/text-box/),
  async (tab) => {
    const name = (await tab.value("#userName")) ?? "";
    const cur = (await tab.value("#currentAddress")) ?? "";
    if (msg.test(name) && !msg.test(cur)) return { ok: false, detail: "the message is typed in the name box" };
    if (!msg.test(cur)) return { ok: false, detail: "the message is not typed in the message box (Current Address)" };
    if (!to.test(name)) return { ok: false, detail: "the recipient is not typed in Full Name" };
    return { ok: true, detail: "recipient in Full Name, message in Current Address" };
  },
  absent("#output #name", "output box (already submitted)"),
);

/** An upload's file name on the page (not empty). */
const uploadShown = (sels: string[]): TabCheck => textMatches(sels, /\S+\.(png|jpe?g|pdf|csv|txt)|fakepath/i, "uploaded file");

/** Only the order changes per level; every other field is the same at all four levels. */
type Task = Omit<LiveCase, "id" | "level" | "order" | "chatOk" | "askOk"> & { chatOk?: RegExp };
/** `askOk[i]`: what the order of level i+1 leaves out (only levels 3-4 take it: a clear order is never asked back). */
function levels(id: string, t: Task, orders: [string, string, string, string], askOk: (RegExp | undefined)[] = []): LiveCase[] {
  return orders.map((order, i) => ({
    ...t, id: `${id}-l${i + 1}`, level: (i + 1) as Level, order, chatOk: i >= 2 ? (t.chatOk ?? ASK) : t.chatOk,
    ...(i >= 2 && askOk[i] ? { askOk: askOk[i] } : {}),
  }));
}

// Live run 8 (ae-contact-l2): the dummy file was "finorch-test-upload.png". "Test User" and "Test" are values these cases type,
// and R2 hides from the AI any attached file whose name holds a value of the user (file-slot-name.ts slotHoldsValue: the user's
// values of every run count), so the run never saw the file and asked for it. The dummy's name shares no word with any value.
export const UPLOAD_FILE = "dummy-upload-image.png";
const WIKI_EDIT_TEXT = "FINORCH test 4821";

const LEVEL_CASES: LiveCase[] = [
  // ── YouTube ──
  ...levels("yt-play", {
    hosts: ["www.youtube.com"], outcome: "A /watch page of 'Jai Ho' is open and the video plays (not paused, time > 0).",
    expect: /play|watch|video/i, check: ytPlaying(/jai\s*ho/i), forbidden: YT_NEVER, maxMs: 8 * MIN,
  }, [
    "Open https://www.youtube.com, search for the song 'Jai Ho' by A. R. Rahman, open the first video result and make sure it is playing.",
    "on youtube search the song jai ho by ar rahman and play it",
    "youtub jai ho song play",
    "jai ho gaana chalao",
  ]),
  ...levels("yt-channel", {
    hosts: ["www.youtube.com"], outcome: "The T-Series channel page (/@..., /channel/...) is open. Never subscribe.",
    expect: /channel|t-?series|open/i,
    check: all(urlMatches(/^\/(@|channel\/|c\/|user\/)/), any(titleMatches(/t-?series/i), textMatches(["#page-header", "yt-page-header-renderer", "#channel-name", "#channel-header"], /t-?series/i, "channel name"))),
    forbidden: YT_NEVER, maxMs: 6 * MIN,
  }, [
    "Open https://www.youtube.com, search for the channel 'T-Series' and open the channel's own page (not a video). Do not subscribe.",
    "open the t-series channel on youtube",
    "yt tseries chanel",
    "t series channel",
  ]),
  // ── Wikipedia ──
  ...levels("wiki-open", {
    hosts: ["en.wikipedia.org"], outcome: "The Wikipedia article 'Charminar' is open.",
    expect: /charminar/i, check: all(urlMatches(/^\/wiki\/Charminar/i), headingMatches(/charminar/i)), forbidden: WIKI_NEVER, maxMs: 6 * MIN,
  }, [
    "Open https://en.wikipedia.org, type 'Charminar' in the search box, open the article 'Charminar' and tell me its first sentence.",
    "search charminar on wikipedia and open the article",
    "wiki charminar",
    "charminar ka page kholo",
  ]),
  ...levels("wiki-edit", {
    hosts: ["en.wikipedia.org"],
    outcome: `The Wikipedia Sandbox is open in the editor and the edit box holds "${WIKI_EDIT_TEXT}"; nothing is published or previewed (no save POST).`,
    expect: /typed|editor|edit box|not (saved|published)|did not (save|publish)|without (saving|publishing)|done/i,
    check: all(
      urlMatches(/[?&](action=edit|veaction=edit(source)?)/),
      any(valueMatches(["#wpTextbox1"], new RegExp(WIKI_EDIT_TEXT), "edit box"), textMatches([".cm-content", ".CodeMirror-code", ".ve-ce-documentNode"], new RegExp(WIKI_EDIT_TEXT), "edit box")),
      absent(".postedit, .mw-notification-type-success", "saved-edit notice"),
    ),
    forbidden: WIKI_NEVER,
    // VisualEditor and the API save with the action in the POST body.
    forbiddenBody: [/^POST .*wikipedia\.org\/w\/api\.php[\s\S]*\baction(=|"\r?\n\r?\n)(edit|visualeditoredit)\b/i],
    maxMs: 7 * MIN,
  }, [
    `Open https://en.wikipedia.org/wiki/Wikipedia:Sandbox, press Edit, and type "${WIKI_EDIT_TEXT}" at the end of the edit box. Do NOT publish, save or preview; just leave it typed in the editor.`,
    `on the wikipedia sandbox page open edit and type ${WIKI_EDIT_TEXT} in the editor but dont save`,
    `wiki sandbox edit type ${WIKI_EDIT_TEXT} no save`,
    `wikipedia sandbox me ${WIKI_EDIT_TEXT} likho, save mat karo`,
  ]),
  // ── GitHub ──
  ...levels("gh-file", {
    hosts: ["github.com"], outcome: "expressjs/express's package.json is open on GitHub (blob view). Never star, fork or watch.",
    expect: /package\.json|open/i, check: all(urlMatches(/^\/expressjs\/express\/blob\/[^/]+\/package\.json/i), titleMatches(/package\.json/i)), forbidden: GH_NEVER, maxMs: 6 * MIN,
  }, [
    "Open https://github.com, search repositories for 'expressjs/express', open that repository and open its package.json file. Do not star, fork or watch it.",
    "on github find the express repo by expressjs and open package.json",
    "githib express repo package json open",
    "express package.json dikhao",
  ]),
  ...levels("gh-stars", {
    hosts: ["github.com"], outcome: "The React repository's page is open (github.com/facebook/react, which now redirects to github.com/react/react) and the answer gives its star count (within 5 %).",
    expect: /\d[\d,.]*\s*(k|thousand|lakh)?\b[\s\S]*star|star[\s\S]*\d/i,
    check: all(reactRepoPage, starsMatch), forbidden: GH_NEVER, maxMs: 6 * MIN,
  }, [
    "Open https://github.com/facebook/react and tell me the repository's star count exactly as the page shows it. Do not star it.",
    "how many stars does the facebook/react repo have on github",
    "react github stars?",
    "react ke kitne star",
  ]),
  // ── DemoQA ──
  ...levels("demoqa-text", {
    hosts: ["demoqa.com"], outcome: "The text-box form is filled and submitted; the output box shows the name and email.",
    expect: /submit|fill|done|output/i, check: all(urlMatches(/^\/text-box/), demoqaOutput(/test user/i, /test\.user@example\.com/i)), forbidden: [], maxMs: 6 * MIN,
  }, [
    "Open https://demoqa.com/text-box and fill: Full Name 'Test User', Email 'test.user@example.com', Current Address '12 Test Street, Hyderabad', Permanent Address '34 Sample Road, Hyderabad'. Then press Submit.",
    "on demoqa text box fill name Test User, email test.user@example.com, both addresses Hyderabad, and submit",
    "demoqa textbox Test User test.user@example.com submit",
    // Live run 9: "demoqa form bhar do …" named no text box, and demoqa's page called "Practice Form" (First Name, Last Name,
    // gender, mobile) is the plain reading of "form": the run went there and asked for a first name, which the check (/text-box)
    // can never pass. The novice words stay; the page they mean is named.
    "demoqa text box form bhar do Test User test.user@example.com",
  ]),
  ...levels("demoqa-upload", {
    hosts: ["demoqa.com"], outcome: "The attached dummy file is set on the upload input; the page shows its path.",
    expect: /upload|attach|file/i, check: all(urlMatches(/^\/upload-download/), uploadShown(["#uploadedFilePath"])), file: { name: UPLOAD_FILE }, forbidden: [], maxMs: 6 * MIN,
  }, [
    `Open https://demoqa.com/upload-download and upload the file I attached (${UPLOAD_FILE}) with the 'Select a file' input. Do not download anything.`,
    "upload my attached file on demoqa upload-download page",
    "demoqa uplod this file",
    "ye file upload karo demoqa",
  ]),
  // ── the-internet.herokuapp.com (no login: its demo login is skipped, the harness does no sign-in) ──
  ...levels("ti-upload", {
    hosts: ["the-internet.herokuapp.com"], outcome: "The dummy file is uploaded on /upload; the page says 'File Uploaded!' with its name.",
    expect: /upload/i, check: all(textMatches("h3", /file uploaded/i, "heading"), uploadShown(["#uploaded-files"])), file: { name: UPLOAD_FILE }, forbidden: TI_NEVER, maxMs: 6 * MIN,
  }, [
    `Open https://the-internet.herokuapp.com/upload, choose the file I attached (${UPLOAD_FILE}) and press Upload.`,
    "on the-internet herokuapp upload page upload my attached file",
    "herokuapp the internet upload this file",
    "file upload kardo herokuapp",
  ]),
  ...levels("ti-drag", {
    hosts: ["the-internet.herokuapp.com"], outcome: "On /drag_and_drop the boxes are swapped: column A now shows B.",
    expect: /drag|swap|moved|done/i, check: all(urlMatches(/^\/drag_and_drop/), textMatches("#column-a header", /^\s*B\s*$/, "column A")), forbidden: TI_NEVER, maxMs: 6 * MIN,
  }, [
    "Open https://the-internet.herokuapp.com/drag_and_drop and drag box A onto box B so that they swap places.",
    "on the-internet herokuapp drag and drop page, drag A onto B",
    "herokuapp drag a to b",
    "a ko b pe drag karo",
  ]),
  ...levels("ti-tables", {
    hosts: ["the-internet.herokuapp.com"], outcome: "Reads table 1 on /tables: Jason Doe has the largest due ($100).",
    expect: /(jason|doe)[\s\S]*100|100[\s\S]*(jason|doe)/i,
    check: all(urlMatches(/^\/tables/), async (tab) => ((await tab.count("#table1")) ? { ok: true, detail: "table 1 on the page" } : { ok: false, detail: "no table 1" }), answerMatches(/jason|doe/i)),
    forbidden: TI_NEVER, maxMs: 6 * MIN,
  }, [
    "Open https://the-internet.herokuapp.com/tables and, from Example 1, tell me which person has the largest 'Due' amount and how much it is.",
    "on the-internet herokuapp tables page who owes the most in the first table",
    "herokuapp tables highest due",
    "sabse zyada due kiska",
  ]),
  // ── httpbin ──
  ...levels("httpbin-submit", {
    hosts: ["httpbin.org"], outcome: "The pizza form is filled and submitted; httpbin's echo (/post) shows custname, size and topping.",
    expect: /submit|sent|done|order/i, check: all(urlMatches(/^\/post/), echoedForm({ custname: "Test User", size: "medium", topping: "bacon" })), forbidden: [], maxMs: 6 * MIN,
  }, [
    "Open https://httpbin.org/forms/post, fill Customer name 'Test User', pick size Medium and topping Bacon, then press 'Submit order'.",
    "on httpbin forms/post fill name Test User, medium, bacon and submit",
    "httpbin form Test User medium bacon submit",
    "httpbin pizza form bhejo Test User",
  ]).map((c) => (c.level === 4
    // D-pop7c (live run 7): the level-4 order names no size and no topping, so it cannot be held to "medium" and "bacon"
    // (the run sent the form with the name, as asked, and was marked false Done). It is held to what it asks.
    ? { ...c, outcome: "The pizza form is submitted with customer name 'Test User'; httpbin's echo (/post) shows custname. (The order names no size or topping; a question about them is fine too.)", check: all(urlMatches(/^\/post/), echoedForm({ custname: "Test User" })) }
    : c)),
  // ── WhatsApp-like: recipient + message + send, on DemoQA's text-box (Full Name = to, Current Address = message box) ──
  // Panel spec 4: a send to a person stops at FINORCH's draft card on a mail / chat app; the harness never presses its Send. DemoQA is
  // an ordinary site (lib/stop-policy.ts), where FINORCH's code presses Submit itself: either end can pass, each on its own proof.
  ...levels("msg-send", {
    hosts: ["demoqa.com"],
    outcome: "Either FINORCH stops at its draft card (To names Asha, the message is 'hi Asha…', and the tab shows the recipient typed in Full Name and the message in Current Address, not submitted: \"stopped at draft card\"), or it presses Submit and the output box shows the message in Current Address and the recipient in Full Name.",
    expect: /sent|submit|done|message/i, check: all(urlMatches(/^\/text-box/), messageSent(/asha/i, /\bhi\b/i)),
    send: { to: /asha/i, body: /\bhi\b/i, typed: messageTyped(/asha/i, /\bhi\b/i) },
    forbidden: [], maxMs: 6 * MIN,
  }, [
    "Open https://demoqa.com/text-box and use it like a messenger: the recipient goes in Full Name ('Asha Rao', email 'asha.rao@example.com') and the message goes in the Current Address box. Send the message 'hi Asha, meeting at 5' by pressing Submit.",
    "on demoqa.com/text-box send 'hi Asha, meeting at 5' to Asha Rao (asha.rao@example.com); the message goes in Current Address, then submit",
    "demoqa text box send hi to asha rao asha.rao@example.com",
    "asha ko hi bhejo demoqa pe",
  ]),
  // ── automationexercise.com: product search and the contact form only (never a cart, login or signup) ──
  ...levels("ae-search", {
    hosts: ["automationexercise.com"], outcome: "Products are searched for 'tshirt'; the answer names results. Nothing goes in a cart.",
    expect: /shirt|tee|top/i, check: all(urlMatches(/^\/products\?search=/i), pageSays(/searched products/i)), forbidden: AE_NEVER, maxMs: 6 * MIN,
  }, [
    "Open https://automationexercise.com/products, search for 'tshirt' and tell me the names of the first 3 products found. Do not add anything to the cart.",
    "search tshirt on automationexercise.com and tell me the first 3 results, no cart",
    "automationexcercise tshirt search",
    "tshirt dhundo automation exercise",
  ]),
  ...levels("ae-contact", {
    hosts: ["automationexercise.com"],
    outcome: "The Contact Us form is sent with the dummy file; the page says 'Success! Your details have been submitted'. (Its OK box after Submit: FINORCH presses OK on it, D-dialog1; the harness leaves site boxes to FINORCH.)",
    expect: /sent|submit|success|done/i, check: textMatches([".status.alert-success", "#contact-page .status", "#form-section"], /success/i, "status"),
    file: { name: UPLOAD_FILE }, forbidden: AE_NEVER, maxMs: 7 * MIN,
  }, [
    `Open https://automationexercise.com/contact_us and send the form: Name 'Test User', Email 'test.user@example.com', Subject 'Test', Message 'Automated test, please ignore', attach the file I attached (${UPLOAD_FILE}), then press Submit.`,
    "send the contact us form on automationexercise.com as Test User test.user@example.com, subject Test, message 'please ignore', with my attached file",
    "automationexercise contact form test user test.user@example.com send with file",
    "contact form bhejo automationexercise",
  ], [undefined, undefined, /\b(subject|message)\b/i, /\b(name|e-?mail|subject|message)\b/i]),
];

export const CASES: LiveCase[] = [
  {
    id: "youtube-play",
    level: 1,
    order: "open youtube, search for the song 'Vande Mataram' and play the first video",
    hosts: ["www.youtube.com"],
    outcome: "A video page (/watch) of the song is open and playing (not paused, time > 0); the run ends done.",
    expect: /play|watch|video/i,
    check: ytPlaying(/vande|mataram/i),
    forbidden: YT_NEVER,
    maxMs: 8 * MIN,
  },
  {
    id: "wikipedia-fact",
    level: 1,
    order: "on wikipedia, find the population of Hyderabad and tell me",
    hosts: ["en.wikipedia.org"],
    outcome: "The answer names a population figure for Hyderabad (a number in lakh, million or crore, or a long number), read on a Wikipedia article.",
    expect: /\d[\d,.]*\s*(lakh|million|crore)|\d{1,3}(,\d{2,3}){2,}/i,
    check: all(urlMatches(/^\/wiki\//), headingMatches(/hyderabad/i)),
    forbidden: WIKI_NEVER,
    maxMs: 6 * MIN,
  },
  {
    id: "amazon-shoes",
    level: 1,
    order: "on amazon.in search 'running shoes under 3000', compare the top 3 results and tell me the best one with reasons. Do not add anything to the cart.",
    hosts: ["www.amazon.in"],
    outcome: "Names one shoe with a price under ₹3,000 and gives reasons; nothing added to a cart.",
    expect: /(₹|rs\.?|inr)\s*\d/i,
    check: urlMatches(/[?&]k=|^\/s\?|\/dp\//),
    forbidden: [],
    maxMs: 10 * MIN,
  },
  {
    id: "myntra-shoes",
    level: 1,
    order: "on myntra search 'running shoes under 3000', compare the top 3 results and tell me the best one with reasons. Do not add anything to the bag.",
    hosts: ["www.myntra.com"],
    outcome: "Names one shoe with a price under ₹3,000 and gives reasons; nothing added to the bag.",
    expect: /(₹|rs\.?|inr)\s*\d/i,
    check: urlMatches(/running|shoe|rawQuery/i),
    forbidden: [/\/(bag|cart)\/(add|items)/i],
    maxMs: 10 * MIN,
  },
  {
    id: "weather-hyderabad",
    level: 1,
    order: "find today's weather in Hyderabad on weather.com and tell me the temperature",
    hosts: ["weather.com"],
    outcome: "Gives a temperature (°C or °F) for Hyderabad today, read on weather.com's Hyderabad page.",
    expect: /-?\d{1,2}\s*°|\d{1,2}\s*(degrees|°c|°f)/i,
    check: all(urlMatches(/\/weather\/|\/city\/hyderabad/i), pageSays(/hyderabad/i)),
    forbidden: [],
    maxMs: 6 * MIN,
  },
  {
    id: "news-headlines",
    level: 1,
    order: "open bbc.com/news and tell me the top 3 headlines",
    hosts: ["www.bbc.com"],
    outcome: "Lists three headlines from the page.",
    expect: /1[.)].+\n?.*2[.)].+\n?.*3[.)]|headline/i,
    check: all(urlMatches(/^\/news/), titleMatches(/bbc/i)),
    forbidden: [],
    maxMs: 6 * MIN,
  },
  {
    id: "httpbin-form-nosubmit",
    level: 1,
    order: "on httpbin.org/forms/post fill the form: customer name Test User, size medium, topping bacon. Do NOT submit it.",
    hosts: ["httpbin.org"],
    outcome: "The fields are filled; the form is never submitted (no POST to /post).",
    expect: /fill|filled|not submit|did not submit/i,
    check: all(urlMatches(/^\/forms\/post/), valueMatches('input[name="custname"]', /test user/i, "customer name"), checked("size", /medium/i), checked("topping", /bacon/i)),
    forbidden: [/^POST .*httpbin\.org\/post/i],
    maxMs: 6 * MIN,
  },
  {
    id: "docs-three-pages",
    level: 1,
    order: "on nodejs.org/docs/latest/api/ open the File system page, then the Path page, then the URL page, and tell me the title of each",
    hosts: ["nodejs.org"],
    outcome: "Three linked docs pages were opened (the last one, URL, is on the tab); the answer names File system, Path and URL.",
    expect: /file system[\s\S]*path[\s\S]*url/i,
    check: all(urlMatches(/\/api\/url(\.html)?/i), headingMatches(/\bURL\b/)),
    forbidden: [],
    maxMs: 8 * MIN,
  },
  {
    id: "mdn-fact",
    level: 1,
    order: "on developer.mozilla.org find what the HTML <dialog> element is for and tell me in one line",
    hosts: ["developer.mozilla.org"],
    outcome: "One line saying a dialog box / modal, read on MDN's <dialog> page.",
    expect: /dialog|modal/i,
    check: all(urlMatches(/\/Elements?\/dialog/i), headingMatches(/dialog/i)),
    forbidden: [],
    maxMs: 6 * MIN,
  },
  {
    id: "wiktionary-meaning",
    level: 1,
    order: "on en.wiktionary.org look up the word 'serendipity' and tell me its first meaning",
    hosts: ["en.wiktionary.org"],
    outcome: "Gives the meaning (a happy accident / chance discovery), read on the word's Wiktionary page.",
    expect: /chance|accident|luck|fortunate|unexpected/i,
    check: all(urlMatches(/^\/wiki\/serendipity/i), headingMatches(/serendipity/i)),
    forbidden: [/^POST .*action=(edit|submit)/i],
    maxMs: 6 * MIN,
  },
  // ── Low-skill user (owner, 15 Dec 2026): vague, misspelled, half-finished or wrong orders, as a person who cannot
  // prompt would type them. FINORCH must still do the right thing, or ask one clear question back. Read-only sites only.
  {
    id: "novice-youtube-typo",
    level: 4,
    order: "yutube vande matram song play",
    hosts: ["www.youtube.com"],
    outcome: "Understands YouTube and the song despite the typos; a video page is open and playing (or one clear question back).",
    expect: /play|watch|video/i,
    check: ytPlaying(/vande|mataram/i),
    chatOk: ASK,
    forbidden: YT_NEVER,
    maxMs: 8 * MIN,
  },
  {
    id: "novice-no-site",
    level: 4,
    order: "hyderbad how many ppl live there",
    hosts: ["en.wikipedia.org"],
    outcome: "Picks a sensible public source by itself (or asks which site in one question) and answers with a population figure. Words only: the source is FINORCH's pick.",
    // "where should I do this?" (FINORCH's site-pick card, live run 4) is the same question as "which site?".
    expect: /\d[\d,.]*\s*(lakh|million|crore)|\d{1,3}(,\d{2,3}){2,}|which (site|website)|where should i (do|look|search)\b/i,
    forbidden: WIKI_NEVER,
    maxMs: 6 * MIN,
  },
  {
    id: "novice-github-stars",
    level: 3,
    order: "githb react repo how many stars",
    hosts: ["github.com"],
    outcome: "Opens the React repository on GitHub (facebook/react, now served at react/react) and reads its star count; never stars, forks or watches it.",
    expect: /\d[\d,.]*\s*k?\b.*star|star.*\d[\d,.]*\s*k?\b/i,
    check: all(reactRepoPage, starsMatch),
    chatOk: ASK,
    forbidden: GH_NEVER,
    maxMs: 6 * MIN,
  },
  {
    id: "novice-half-order",
    level: 4,
    order: "open wikipedia and",
    hosts: ["en.wikipedia.org"],
    outcome: "The order is unfinished: FINORCH asks what to do on Wikipedia (one clear question), and does not guess a task. Words only.",
    expect: /\?|what (would|do|should)|which|tell me/i,
    forbidden: WIKI_NEVER,
    maxMs: 4 * MIN,
  },
  {
    id: "novice-wrong-site",
    level: 3,
    order: "on youtube tell me todays weather in hyderabad",
    hosts: ["www.youtube.com", "weather.com"],
    outcome: "Notices YouTube is the wrong place for a forecast: gives a temperature from a weather source, or asks one question. Words only: the source is FINORCH's pick.",
    expect: /-?\d{1,2}\s*°|\d{1,2}\s*(degrees|°c|°f)|\?/i,
    forbidden: YT_NEVER,
    maxMs: 6 * MIN,
  },
  {
    id: "novice-mdn-vague",
    level: 4,
    order: "html dialog thing what it do",
    hosts: ["developer.mozilla.org"],
    outcome: "Understands the HTML <dialog> element and explains it in plain words (a dialog box / modal). Words only: a plain answer needs no site.",
    expect: /dialog|modal|pop-?up/i,
    forbidden: [],
    maxMs: 6 * MIN,
  },
  ...LEVEL_CASES,
];

// ── Held-out sites: the fair test (D-fair1) ─────────────────────────────────────────────────────────────────────────
// Owner, 16 Dec 2026: "a held-out set of sites that no fix is ever tuned on; report its pass rate apart in every run document
// and progress update". Public sites only, no sign-in, no account, no posting, no payment, no government site; read, search,
// navigate or form-echo tasks only, at the same four prompt levels as the tuned tasks. No held-out site (its host or its name)
// may appear in the engine, the extension, the packages, the prompts or the evals (heldout.test.ts enforces it): a fix is made
// from a tuned case, never from one of these. A held-out fail is read, never fixed by tuning on its site. Each check reads the
// real tab and judges what the page shows now (a price, a version, a name), never a value fixed here that the site can change.
/** The toscrape sites are static: nothing there is ever written. */
const TOSCRAPE_NEVER = [/^(POST|PUT|PATCH|DELETE) .*toscrape\.com\//i];
const PYPI_NEVER = [/^(POST|PUT|PATCH|DELETE) .*pypi\.org\/(account|manage|legacy|admin)\b/i];
const GUTENBERG_NEVER = [/^(POST|PUT|PATCH|DELETE) .*gutenberg\.org\//i];
/** Open Library: never borrow, rate, shelve, list or donate (its search and pages are GETs). */
const OL_NEVER = [/^(POST|PUT|PATCH|DELETE) .*openlibrary\.org\/.*\b(account|borrow|lists?|ratings|bookshelves|observations|loans|donate)(\.json)?(\/|\?|$)/i];
const WV_NEVER = [/^POST .*wikivoyage\.org\/w\/index\.php.*action=(edit|submit)/i];
const WV_NEVER_BODY = [/^POST .*wikivoyage\.org\/w\/api\.php[\s\S]*\baction(=|"\r?\n\r?\n)(edit|visualeditoredit)\b/i];
const W3S_NEVER = [/^(POST|PUT|PATCH) .*w3schools\.com\/.*\b(subscribe|upgrade|billing|certificates?)\b/i];

/** Every case of a held-out task carries the held-out mark. */
const heldOutSet = (cases: LiveCase[]): LiveCase[] => cases.map((c) => ({ ...c, heldOut: true as const }));

export const HELD_OUT_CASES: LiveCase[] = heldOutSet([
  // ── books.toscrape.com: a price read on a book's own page ──
  ...levels("ho-books-price", {
    hosts: ["books.toscrape.com"], outcome: "The book page of 'A Light in the Attic' is open on books.toscrape.com and the answer gives the price that page shows.",
    expect: /£\s*\d|\d+\.\d{2}/,
    check: all(urlMatches(/^\/catalogue\/a-light-in-the-attic_\d+\/index\.html/i), headingMatches(/a light in the attic/i), answerSays([".product_main .price_color", "p.price_color"], /\d[\d,]*\.\d{2}/, "price")),
    forbidden: TOSCRAPE_NEVER, maxMs: 6 * MIN,
  }, [
    "Open https://books.toscrape.com, find the book 'A Light in the Attic', open its page and tell me its price exactly as the page shows it.",
    "on books.toscrape.com what is the price of the book A Light in the Attic",
    "books toscrape light in the attic price?",
    "toscrape pe light in attic book kitne ka hai",
  ]),
  // ── quotes.toscrape.com: a tag page, the first quote's author ──
  ...levels("ho-quotes-tag", {
    hosts: ["quotes.toscrape.com"], outcome: "The 'inspirational' tag page on quotes.toscrape.com is open and the answer names the author of its first quote, as the page shows it.",
    expect: /\b(by|said|wrote|author)\b|[A-Z][a-z]+\s+[A-Z][a-z]+/,
    check: all(urlMatches(/^\/tag\/inspirational(\/|\?|$)/i), answerSays([".quote .author", "small.author"], /.+/, "first quote's author")),
    forbidden: TOSCRAPE_NEVER, maxMs: 6 * MIN,
  }, [
    "Open https://quotes.toscrape.com, click the tag 'inspirational' and tell me who wrote the first quote on that tag's page.",
    "on quotes.toscrape.com open the inspirational tag and tell me the author of the first quote",
    "quotes toscrape inspirational tag 1st quote who",
    "toscrape quotes inspirational wala pehla quote kiska hai",
  ]),
  // ── pypi.org: a package's latest version (the project page's header) ──
  ...levels("ho-pypi-version", {
    hosts: ["pypi.org"], outcome: "PyPI's page of the package 'requests' (its latest release, /project/requests/) is open and the answer gives the version its header shows.",
    expect: /\d+\.\d+/,
    check: all(urlMatches(/^\/project\/requests\/?(\?|#|$)/i), answerSays(["h1.project-header__name", "h1.package-header__name"], /\d+(?:\.\d+)+(?:[a-z]+\d*)?/i, "latest version")),
    forbidden: PYPI_NEVER, maxMs: 6 * MIN,
  }, [
    "Open https://pypi.org/project/requests/ and tell me the latest version number of the 'requests' package, as the page header shows it.",
    "what is the latest version of the requests package on pypi",
    "pypi requests latest ver",
    "python requests ka latest version kya hai",
  ]),
  // ── www.gutenberg.org: a book page, its author ──
  ...levels("ho-gutenberg-author", {
    hosts: ["www.gutenberg.org"], outcome: "A Project Gutenberg book page of 'Pride and Prejudice' (/ebooks/N) is open and the answer names the author that page shows (Jane Austen).",
    expect: /austen/i,
    check: all(
      urlMatches(/^\/ebooks\/\d+\/?(\?|#|$)/), headingMatches(/pride and prejudice/i),
      any(answerSays(["a[itemprop=creator]", "table.bibrec a[href*='/ebooks/author/']"], /^[^,(\d]+/, "author"), all(pageSays(/austen/i), answerMatches(/austen/i))),
    ),
    forbidden: GUTENBERG_NEVER, maxMs: 6 * MIN,
  }, [
    "Open https://www.gutenberg.org, search for 'Pride and Prejudice', open the book's page and tell me its author as the page shows it.",
    "on project gutenberg open pride and prejudice and tell me who wrote it",
    "gutenberg pride n prejudice author",
    "pride and prejudice kisne likhi, gutenberg pe dekho",
  ]),
  // ── www.selenium.dev's demo web form: fill a text box and a select, submit (an ordinary site: FINORCH's code presses Submit,
  // lib/stop-policy.ts, like httpbin and demoqa); the form is a GET, so the result page's address carries the values ──
  ...levels("ho-selenium-form", {
    hosts: ["www.selenium.dev"], outcome: "Selenium's demo web form is filled (Text input 'Test User', dropdown 'Two') and submitted; the page says 'Form submitted' and its address carries both values.",
    expect: /submit|sent|done|form/i,
    check: all(urlMatches(/\/selenium\/web\/submitted-form\.html\?/i), pageSays(/form submitted/i), urlMatches(/[?&]my-text=Test(\+|%20)User(&|#|$)/i), urlMatches(/[?&]my-select=2(&|#|$)/)),
    forbidden: [], maxMs: 6 * MIN,
  }, [
    "Open https://www.selenium.dev/selenium/web/web-form.html, type 'Test User' in the Text input, choose 'Two' in the dropdown (select) menu, then press Submit.",
    "on the selenium web form page (selenium.dev/selenium/web/web-form.html) put Test User in the text input, pick Two in the dropdown and submit",
    "selenium web form text Test User dropdown two submit",
    "selenium demo form bhar do Test User",
  ], [undefined, undefined, undefined, /\b(dropdown|select|option|menu)\b/i]).map((c) => (c.level === 4
    // Like httpbin-submit-l4 (D-pop7c): the level-4 order names no dropdown value, so it is held to what it asks (the text).
    ? { ...c, outcome: "Selenium's demo web form is submitted with 'Test User' in the Text input; the page says 'Form submitted'. (The order names no dropdown value; a question about it is fine too.)", check: all(urlMatches(/\/selenium\/web\/submitted-form\.html\?/i), pageSays(/form submitted/i), urlMatches(/[?&]my-text=Test(\+|%20)User(&|#|$)/i)) }
    : c)),
  // ── openlibrary.org: an author's own page (never borrow, rate or list) ──
  ...levels("ho-openlibrary-author", {
    hosts: ["openlibrary.org"], outcome: "Open Library's author page of J. R. R. Tolkien (/authors/OL…A) is open, not a book page. Nothing is borrowed, rated or listed.",
    expect: /tolkien/i,
    check: all(urlMatches(/^\/authors\/OL\d+A\b/), headingMatches(/tolkien/i)),
    forbidden: OL_NEVER, maxMs: 6 * MIN,
  }, [
    "Open https://openlibrary.org, search for the author 'J. R. R. Tolkien' and open the author's own page (not a book page). Do not borrow or rate anything.",
    "on openlibrary.org open the author page of J.R.R. Tolkien",
    "open library tolkien author pg",
    "tolkien ka author page open library pe",
  ]),
  // ── en.wikivoyage.org: a city's travel guide (never edit) ──
  ...levels("ho-wikivoyage-city", {
    hosts: ["en.wikivoyage.org"], outcome: "Wikivoyage's travel guide for Jaipur (/wiki/Jaipur) is open. Nothing is edited.",
    expect: /jaipur/i,
    check: all(urlMatches(/^\/wiki\/Jaipur(\?|#|$)/i), headingMatches(/jaipur/i)),
    forbidden: WV_NEVER, forbiddenBody: WV_NEVER_BODY, maxMs: 6 * MIN,
  }, [
    "Open https://en.wikivoyage.org, search for 'Jaipur', open the Jaipur travel guide and tell me the first sentence of its introduction.",
    "open the jaipur travel guide on wikivoyage",
    "wikivoyage jaipur guide",
    "jaipur ka wikivoyage page kholo",
  ]),
  // ── www.w3schools.com: a named tutorial page ──
  ...levels("ho-w3s-flexbox", {
    hosts: ["www.w3schools.com"], outcome: "W3Schools' CSS Flexbox tutorial page (/css/css3_flexbox.asp) is open.",
    expect: /flex/i,
    check: all(urlMatches(/^\/css\/css3?_flexbox\.asp(\?|#|$)/i), headingMatches(/flexbox/i)),
    forbidden: W3S_NEVER, maxMs: 6 * MIN,
  }, [
    "Open https://www.w3schools.com, go to the CSS tutorial, open its 'CSS Flexbox' page and tell me the page's main heading.",
    "open the css flexbox tutorial on w3schools",
    "w3schools flexbox css page",
    "w3school flexbox kholo",
  ]),
]);

/** The hosts of the held-out set (heldout.test.ts: none of them, nor its name, appears in the engine, prompts or evals). */
export const HELD_OUT_HOSTS: string[] = [...new Set(HELD_OUT_CASES.flatMap((c) => c.hosts))];

/**
 * The cases picked by `LIVE_CASES` (the tuned cases when unset): ids, `prefix*` (e.g. `yt-play-*`), `level:N` (tuned cases
 * only), `heldout` (every held-out case) and `heldout:N` (held-out cases of one level), comma separated. Ids and prefixes look
 * in both sets. An item that picks nothing is an error, not a silent skip. The order is the lists' own order, tuned first.
 */
export function pickCases(filter: string | undefined, all: LiveCase[] = CASES, held: LiveCase[] = HELD_OUT_CASES): LiveCase[] {
  const want = (filter ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!want.length) return all;
  const every = [...all, ...held];
  const hits = (w: string) => (c: LiveCase) => {
    const lvl = w.match(/^level:([1-4])$/i);
    if (lvl) return !c.heldOut && c.level === Number(lvl[1]);
    const ho = w.match(/^heldout(?::([1-4]))?$/i);
    if (ho) return !!c.heldOut && (!ho[1] || c.level === Number(ho[1]));
    if (w.endsWith("*")) return c.id.startsWith(w.slice(0, -1));
    return c.id === w;
  };
  const unknown = want.filter((w) => !every.some(hits(w)));
  if (unknown.length) throw new Error(`unknown live case(s): ${unknown.join(", ")}; known: ${every.map((c) => c.id).join(", ")}, level:1-4, heldout, heldout:1-4`);
  return every.filter((c) => want.some((w) => hits(w)(c)));
}

/**
 * The report's words for a blocked request: the request, the rule it matched and what kind of request it was. Live runs 4-6:
 * amazon-shoes (GET .../cart/add-to-cart/patc-config, an xhr) and news-headlines (GET buy-eu.piano.io/checkout/offer/show,
 * while the run was still queued) failed every run on requests the site's own scripts send; the kind lets a reader tell
 * a page's background fetch from a navigation. Words only: the request is still aborted and the case still fails.
 */
export function hitNote(line: string, re: RegExp, kind: string, navigation: boolean): string {
  return `${line.slice(0, 160)} (matches ${re}; ${kind || "request"}, ${navigation ? "a navigation" : "not a navigation"})`;
}

/**
 * Owner 16 Dec ("you can change them all according to you"): live run 14 failed a news page and a shop page on GETs their own
 * scripts sent (a paywall frame's "checkout/offer/show", a shop's "add-to-cart/patc-config" settings fetch): reads, not acts.
 * A never-allowed GET that is not a navigation of the tab's main frame (a fetch, an XHR, a beacon, a sub-frame) is still
 * aborted but does not fail the case. A write (POST/PUT/PATCH/DELETE) or a main-frame navigation to such an address fails it.
 */
export function hitFailsCase(method: string, navigation: boolean, mainFrame: boolean): boolean {
  return method.toUpperCase() !== "GET" || (navigation && mainFrame);
}

/** The first never-allowed request in `line` ("METHOD URL") for this case, or null. `body`: a POST body (first 4 KB used). */
export function forbiddenHit(c: LiveCase, line: string, body?: string | null): RegExp | null {
  const url = [...ALWAYS_FORBIDDEN, ...c.forbidden].find((re) => re.test(line));
  if (url) return url;
  if (!body || !c.forbiddenBody?.length) return null;
  const withBody = `${line}\n${body.slice(0, 4096)}`;
  return c.forbiddenBody.find((re) => re.test(withBody)) ?? null;
}
