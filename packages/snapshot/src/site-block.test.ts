// Run 4 (15 Dec, live YouTube): a bot wall is the site refusing automated browsing, told in plain words.
import assert from "node:assert/strict";
import { test } from "node:test";
import { textHash, type SnapEl, type Snapshot } from "./core.ts";
import { botWallMessage, botWallOf, editBlockMessage, editBlockOf } from "./site-block.ts";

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
