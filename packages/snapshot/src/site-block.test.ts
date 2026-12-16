// Run 4 (15 Dec, live YouTube): a bot wall is the site refusing automated browsing, told in plain words.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { snapshot, textHash, type SnapEl, type Snapshot } from "./core.ts";
import { fromDom, type DomLike } from "./dom.ts";
import { siteEditBlockPhrases } from "@orchesh/shared";
import { botWallMessage, botWallOf, editBlockMessage, editBlockOf, playbackRefusedMessage, playbackRefusedOf, siteErrorPageOf, verifyingPageOf } from "./site-block.ts";

const page = (els: Omit<SnapEl, "id">[], texts: string[] = []): Snapshot =>
  ({ page_sig: "p", url_path: "/watch", text_hashes: texts.map(textHash), els: els.map((e, id) => ({ ...e, id })) });

test("run 4: YouTube's wall, seen only as a hash of free text, is a not_a_bot wall", () => {
  const s = page([{ role: "button", label: "Sign in" }, { role: "link", label: "Learn more" }], ["Sign in to confirm you’re not a bot", "This helps protect our community."]);
  assert.equal(botWallOf(s), "not_a_bot");
  assert.equal(botWallOf(page([], ["Sign in to  confirm you're not a bot"])), "not_a_bot", "spacing and the straight apostrophe");
});

test("run 4: other walls by hash or by a kept label", () => {
  assert.equal(botWallOf(page([], ["Our systems have detected unusual traffic from your computer network."])), "unusual_traffic");
  assert.equal(botWallOf(page([{ role: "heading", label: "Verify you are human by completing the action below." }])), "verify_human");
  assert.equal(botWallOf(page([{ role: "heading", label: "Access to this page has been denied" }])), "access_denied");
  assert.equal(botWallOf(page([{ role: "error", label: "Please confirm that you're not a robot" }])), "not_a_bot");
});

test("run 4: no wall on ordinary pages, an article about bots or a control's label", () => {
  assert.equal(botWallOf(page([{ role: "heading", label: "Jai Ho" }, { role: "button", label: "Play" }], ["A.R. Rahman"])), undefined);
  assert.equal(botWallOf(page([{ role: "text", label: "A CAPTCHA is a test that asks users to confirm you are not a robot; it was introduced in 2000 and is used by many large websites to block spam." }])), undefined, "long content");
  assert.equal(botWallOf(page([{ role: "button", label: "Confirm you are not a robot" }, { role: "link", label: "Are you a robot?" }])), undefined, "a control or link is not the wall's text");
});

test("run 4: the message says the site blocks automated browsing, never 'do the next step'", () => {
  const m = botWallMessage("www.youtube.com", "not_a_bot");
  assert.match(m, /^www\.youtube\.com is blocking automated browsing/);
  assert.match(m, /never tries to get past a bot check/);
  assert.doesNotMatch(m, /next step|do it in the tab|yourself/i);
  assert.ok(m.length <= 160, "fits the chat's card summary");
});

// Live run 5 (wiki-edit): Wikipedia's "View source" page for a blocked network, as the snapshot keeps it.
const viewSource = (texts: string[], extra: Omit<SnapEl, "id">[] = []) => page([
  { role: "heading", label: "View source for Wikipedia:Sandbox" },
  { role: "link", label: "globally blocked" },
  ...extra,
  { role: "textbox", label: "Wikitext source editor", state: "disabled" },
], texts);

test("run 5: Wikipedia's blocked-network page is an edit block, by its sentences, its locked box or its block link", () => {
  assert.equal(editBlockOf(viewSource(["You do not have permission to edit this page, for the following reason:", "This block affects editing on all Wikimedia wikis."])), "blocked");
  assert.equal(editBlockOf(page([], ["You do not have permission to edit this page, for the following reason:"])), "no_permission", "the refusal sentence alone");
  assert.equal(editBlockOf(viewSource([])), "blocked", "View source + a locked box + the block link");
  assert.equal(editBlockOf(page([{ role: "heading", label: "View source for Main Page" }, { role: "textbox", label: "Wikitext source editor", state: "disabled" }])), "no_permission", "a protected page");
  assert.equal(editBlockOf(page([{ role: "text", label: "Your IP address has been blocked from editing." }, { role: "textbox", label: "Editor", state: "disabled" }])), "blocked");
});

test("D-sites: a site's own block sentence counts only when the tab's site note passes it (siteBlocked)", () => {
  const own = "This block affects editing on all Wikimedia wikis.";
  const locked = page([{ role: "textbox", label: "Editor", state: "disabled" }], [own]);
  assert.equal(editBlockOf(locked), undefined, "not a general sentence: another site's page is not blocked by it");
  assert.equal(editBlockOf(locked, [own]), "blocked", "on the note's own site it is a block sentence");
  assert.equal(editBlockOf(page([], [own]), [own]), undefined, "still only beside a locked box");
});

test("run 5: no edit block on an editable page or in an article about blocks", () => {
  assert.equal(editBlockOf(page([{ role: "heading", label: "Editing Wikipedia:Sandbox" }, { role: "textbox", label: "Wikitext source editor" }])), undefined);
  assert.equal(editBlockOf(page([{ role: "heading", label: "Wikipedia:Blocking policy" }, { role: "link", label: "blocked" }, { role: "text", label: "An IP address range is blocked when it is used for abuse." }])), undefined, "no locked box, no refusal sentence");
  assert.equal(editBlockOf(page([{ role: "textbox", label: "Notes", state: "disabled" }])), undefined, "a disabled box alone is not a site block");
});

test("run 5: the edit block message names the site and the page's reason, never 'locked' alone or a step for the user", () => {
  const m = editBlockMessage("en.wikipedia.org", "blocked");
  assert.match(m, /^en\.wikipedia\.org does not let this browser edit here: the page says this network address is blocked from editing\./);
  assert.match(editBlockMessage("x.test", "no_permission"), /no permission to edit/);
  assert.doesNotMatch(m, /next step|do it in the tab|yourself/i);
  assert.ok(m.length <= 200);
});

// Live run 6 (main 7927a49): the same two refusals again, here through the real page reader (jsdom -> fromDom -> snapshot),
// not hand-made rows: Wikipedia's blocked-network "View source" page (read-only box, the block notice with its link) and
// YouTube's "Sign in to confirm you're not a bot" page. Markup trimmed from the live pages, words as the tabs showed them.
const { JSDOM } = createRequire(new URL("../../../apps/web/package.json", import.meta.url))("jsdom") as {
  JSDOM: new (html: string) => { window: { document: { body: unknown } } };
};
const live = (html: string, url: string) => snapshot(fromDom(new JSDOM(`<!doctype html><body>${html}</body>`).window.document.body as DomLike), { url }).snapshot;

const WIKI_VIEW_SOURCE = `
<div id="content"><h1 id="firstHeading">View source for Wikipedia:Sandbox</h1>
<div id="bodyContent"><div id="mw-content-text">
<p>You do not have permission to edit this page, for the following reason:</p>
<div class="mw-globalblocking-blocked"><p><b>This IP address range has been <a href="/wiki/m:Global_blocks">globally blocked</a>.</b></p>
<p>This does not affect your ability to <i>read</i> Wikipedia pages.</p>
<p>This block affects editing on all Wikimedia wikis.</p>
<p>The IP address range 3.41.210.0/24 has been globally blocked for the following reason(s): Open proxy/Webhost: Datacenter</p></div>
<p>You can view and copy the source of this page:</p>
<textarea readonly="" id="wpTextbox1" aria-label="Wikitext source editor">{{Please leave this line alone (sandbox heading)}}</textarea>
</div></div></div>`;

test("live run 6: Wikipedia's real blocked-network page, through the page reader, is an edit block (and its message says so)", () => {
  const s = live(WIKI_VIEW_SOURCE, "https://en.wikipedia.org/w/index.php?title=Wikipedia:Sandbox&action=edit");
  assert.ok(s.els.some((e) => e.role === "textbox" && e.state === "disabled"), "the read-only box reads as locked");
  // D-sites: the engine passes the tab's own site note's block sentences (training.ts handOffRefusal), as here.
  const own = siteEditBlockPhrases("en.wikipedia.org");
  assert.equal(editBlockOf(s, own), "blocked");
  assert.equal(editBlockOf(s), "no_permission", "without its site note the page still refuses (its general sentence)");
  assert.match(editBlockMessage("en.wikipedia.org", editBlockOf(s, own)!), /does not let this browser edit here: the page says this network address is blocked/);
  assert.equal(botWallOf(s), undefined, "an edit block is not a bot wall");
  const open = live(WIKI_VIEW_SOURCE.replace(/View source for/, "Editing").replace(/<p>You do not have[\s\S]*?<\/div>\n<p>You can view[^<]*<\/p>/, "").replace(' readonly=""', ""), "https://en.wikipedia.org/w/index.php?title=Wikipedia:Sandbox&action=edit");
  assert.equal(editBlockOf(open, own), undefined, "the same editor, open to edits, is no block");
});

test("live run 6: YouTube's real bot wall, through the page reader, is a not_a_bot wall whose message never offers to try it", () => {
  const s = live(`<div id="container"><div class="yt-player-error-message-renderer"><div id="reason">Sign in to confirm you’re not a bot</div>
<div id="subreason">This helps protect our community. <a href="https://support.google.com/youtube/answer/3037019">Learn more</a></div>
<a href="https://accounts.google.com/ServiceLogin"><button>Sign in</button></a></div></div>`, "https://www.youtube.com/watch?v=Yc5OyXmHD0w");
  assert.equal(botWallOf(s), "not_a_bot");
  assert.equal(editBlockOf(s), undefined);
  const m = botWallMessage("www.youtube.com", botWallOf(s)!);
  assert.match(m, /blocking automated browsing/);
  assert.match(m, /never tries to get past a bot check/);
  assert.doesNotMatch(m, /sign in|do it in the tab|next step/i);
});

// Live runs 5 and 6 (myntra-shoes): myntra's bare error page, through the page reader, as the tab showed it.
test("live run 6: myntra's bare error page is a site error page; the same words beside controls are not", () => {
  const s = live(`<div class="container"><h1>Oops! Something went wrong</h1><hr><p>Please contact your administrator</p></div>`, "https://www.myntra.com/");
  assert.equal(s.els.length > 0, true);
  assert.equal(siteErrorPageOf(s), true);
  assert.equal(botWallOf(s), undefined, "an error page is no bot wall");
  const banner = live(`<h2>Something went wrong</h2><input aria-label="Search for products"><button>Search</button>`, "https://www.myntra.com/");
  assert.equal(siteErrorPageOf(banner), false, "a page with controls is acted on");
  assert.equal(siteErrorPageOf(live(`<h1>Running shoes</h1><p>Light and fast.</p>`, "https://x.test/")), false, "an ordinary page with no control");
});

// Live run 7 (ae-search-l1): automationexercise.com answered the CI browser with its anti-bot interstitial (the step screenshots
// show only "Please wait while your request is being verified..." in green on white). Markup as such pages are built: a styled
// div, a script that would prove the browser and reload, and nothing to click.
const VERIFYING = `<style>.c{color:#4a8f5a;letter-spacing:2px}</style><div class="c" id="sg">Please wait while your request is being verified...</div>
<script>/* proof-of-work, then location.reload() */</script>`;

test("live run 7: a 'request is being verified' interstitial is seen through the real page reader; never at once a bot wall", () => {
  const s = live(VERIFYING, "https://automationexercise.com/products");
  assert.equal(verifyingPageOf(s), true);
  assert.equal(botWallOf(s), undefined, "no wall at once: such a page may pass by itself (the run waits its load looks first)");
  // Cloudflare's own words, and the same sentence as a kept label.
  assert.equal(verifyingPageOf(page([], ["Checking if the site connection is secure"])), true);
  assert.equal(verifyingPageOf(page([{ role: "heading", label: "Just a moment while your request is being verified" }])), true);
  // A page with anything to act on is no interstitial (a shop's banner that says it verifies an order is page content).
  assert.equal(verifyingPageOf(live(`${VERIFYING}<a href="/">Home</a>`, "https://automationexercise.com/")), false);
  assert.equal(verifyingPageOf(live(`<h1>Products</h1><p>All products</p>`, "https://automationexercise.com/")), false);
  assert.match(botWallMessage("automationexercise.com", "verifying"), /^automationexercise\.com is blocking automated browsing: it keeps this browser on its "your request is being verified" page and never lets it in\. FINORCH never tries to get past a bot check, so this run stopped here\.$/);
});

// Live run 8 (yt-play-l2): YouTube's player said "Video unavailable / This content isn't available" for the asked song and for every
// video of the Mix it moved on to. The player's error markup (trimmed from the live watch page) through the real page reader.
const YT_UNAVAILABLE = `<ytd-watch-flexy><div id="player"><div class="html5-video-player ytp-error-shown">
<div class="ytp-error" role="alert" data-layer="4"><div class="ytp-error-content"><div class="ytp-error-content-wrap">
<div class="ytp-error-content-wrap-reason"><span>Video unavailable</span></div>
<div class="ytp-error-content-wrap-subreason"><span>This content isn’t available.</span></div></div></div></div></div></div>
<h1 class="style-scope ytd-watch-metadata"><yt-formatted-string>A. R. Rahman, The Pussycat Dolls - Jai Ho (You Are My Destiny) ft. Nicole Scherzinger</yt-formatted-string></h1>
<button aria-label="Subscribe">Subscribe</button></ytd-watch-flexy>`;

test("live run 8: YouTube's 'Video unavailable' player error is a page that does not play; an ordinary watch page is not", () => {
  const s = live(YT_UNAVAILABLE, "https://www.youtube.com/watch?v=Yc5OyXmHD0w&list=RDYc5OyXmHD0w&start_radio=1");
  assert.equal(playbackRefusedOf(s), true, JSON.stringify(s.els.map((e) => [e.role, e.label])));
  assert.equal(botWallOf(s), undefined, "no bot wall: a different refusal");
  const ok = live(`<h1>Jai Ho Slumdog Millionaire (Full Song)</h1><button aria-label="Play">Play</button><p>This video is about a song that is unavailable on some radio stations in many places.</p>`, "https://www.youtube.com/watch?v=x");
  assert.equal(playbackRefusedOf(ok), false);
  assert.equal(playbackRefusedOf(page([{ role: "link", label: "Video unavailable" }])), false, "a link's label is not the player's error");
  const m = playbackRefusedMessage("www.youtube.com");
  assert.match(m, /^www\.youtube\.com does not play videos in this browser/);
  assert.doesNotMatch(m, /next step|bot check/i);
});
