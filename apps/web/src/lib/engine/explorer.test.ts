/**
 * Bug of 6 Dec 2026 (run 01a247d2, "message hi to chinnuuuu on whatsapp"): the AI typed session.search_query in the
 * WhatsApp search, the chat row whose name equals the typed text showed as "[session.search_query]", and the prompt
 * never said what that tag means. The AI clicked a near-name row ("... Chinna") and then gave up.
 * Fix: a code-built note after the value names says what "[session.x]" in the page table means (value never sent, R2).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { textHash, toBudgetTable, type Snapshot } from "@orchesh/snapshot";
import { bindHash } from "@orchesh/db";
import { DIFF_MARK, MAX_HISTORY_TOKENS, diffTable, explorerVars, forgetRun, memOf, newPageType, overHistoryCap, pickTier, SESSION_TAG_NOTE, startsWithTags, valueNamesBlock, withoutSessionText } from "./explorer";
import { RULES_HEADING } from "../memory/memory";

test("the value names block explains the [session.x] tag and never holds a value", () => {
  const block = valueNamesBlock([
    { name: "session.search_query", label: "Search", filled: true },
    { name: "session.message", label: "Message", filled: false },
  ]);
  assert.ok(block.startsWith("session.search_query: Search\nsession.message: Message (empty: use ASK)\n"));
  assert.ok(block.endsWith(SESSION_TAG_NOTE));
  assert.match(SESSION_TAG_NOTE, /"\[session\.x\]" means the page shows the text of value session\.x/);
  assert.match(valueNamesBlock([]), /^\(none\)\n/);
});

test("a search result row named like the typed value reaches the AI as a clickable [session.x] button", () => {
  const snap: Snapshot = {
    page_sig: "p", url_path: "/", text_hashes: [],
    els: [
      { id: 0, role: "textbox", label: "Search or start a new chat", state: "filled" },
      { id: 1, role: "button", label: "chinnu" },
      { id: 2, role: "button", label: "DraperU bio degradable bottle Chinna" },
    ],
  };
  const table = toBudgetTable(withoutSessionText(snap, new Map([[textHash("chinnu"), "session.search_query"]]))).text;
  assert.match(table, /\[1\] button "\[session\.search_query\]"/);
  assert.ok(!table.includes("chinnu"), "the value itself never reaches the AI (R2)");
});

test("an option equal to a session value is dropped, not tagged: its place in an ordered list would show it (R2)", () => {
  const snap: Snapshot = {
    page_sig: "p", url_path: "/", text_hashes: [],
    els: [{ id: 0, role: "combobox", label: "Kerala", opts: 4, options: ["Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra"], selected: "Kerala" }],
  };
  const out = withoutSessionText(snap, new Map([[textHash("Kerala"), "session.state"]]));
  const el = out.els[0]!;
  assert.deepEqual(el.options, ["Karnataka", "Madhya Pradesh", "Maharashtra"]);
  assert.equal(el.label, "[session.state]");
  assert.equal(el.selected, "[session.state]");
  const table = toBudgetTable(out).text;
  assert.ok(!table.includes("Kerala"), "the value never reaches the AI (R2)");
});

test("M5 D3: approved rules for the run's site + me reach the explorer as the first lines of the guide var", () => {
  const vars = explorerVars(
    { goal: "send hi to chinnu", guide: "Hints from the user (newest last):\n- the chat list is on the left", done: [], snap: null },
    { values: [], files: [], sites: ["web.whatsapp.com"], rules: [{ text: "Always press Escape to close pop-ups" }, { text: "Never click Archive" }] },
  );
  assert.ok(vars.guide.startsWith(`${RULES_HEADING}\n- Always press Escape to close pop-ups\n- Never click Archive\n\nHints from the user`));
  assert.equal(explorerVars({ goal: "g", done: [], snap: null }, { values: [], files: [], sites: [], rules: [] }).guide, "");
});

test("D-sites: only the notes of the site the tab is on reach the explorer ({{site_notes}}), and none when the tab is elsewhere", () => {
  const notes = [{ id: "a", hosts: ["shop-a.test"], hints: ["Shop A lists sizes under the price."] }, { id: "b", hosts: ["shop-b.test"], hints: ["Shop B only."] }];
  const got = { values: [], files: [], sites: [], rules: [], notes };
  assert.equal(explorerVars({ goal: "g", done: [], snap: null, tabHost: "www.shop-a.test" }, got).site_notes, "\n# Notes on the site the tab is on (written by FINORCH)\nShop A lists sizes under the price.\n");
  assert.equal(explorerVars({ goal: "g", done: [], snap: null, tabHost: "other.test" }, got).site_notes, "", "no section, no tokens");
  assert.equal(explorerVars({ goal: "g", done: [], snap: null }, got).site_notes, "", "no tab host: no site's notes");
  assert.equal(explorerVars({ goal: "g", done: [], snap: null, tabHost: "web.whatsapp.com" }, { values: [], files: [], sites: [], rules: [] }).site_notes, "", "the real notes hold no hint lines today");
});

/**
 * M9 H1 (run 01a2486c, "send finorch msg on whatsapp to chinnu"): the contact is "chinnuuuuuuu", the value "chinnu".
 * No exact match, so no tag; the AI saw no sign of its search and went stuck. A lower-cased word prefix (>= 3 chars)
 * that hashes like a value now shows as "[starts with session.x]". Hashes only (bindHash of the value, taken at write
 * time); the value never reaches the AI.
 */
const SALT = "5a1t5a1t5a1t";
const prefixOf = (...vals: [string, string][]) => ({ salt: SALT, hashes: new Map(vals.map(([v, n]) => [bindHash(SALT, v), n])) });

test("H1: a label word that starts with a value shows as [starts with session.x]; exact match keeps [session.x]", () => {
  const snap: Snapshot = {
    page_sig: "p", url_path: "/", text_hashes: [],
    els: [
      { id: 0, role: "textbox", label: "Search or start a new chat", state: "filled" },
      { id: 1, role: "button", label: "chinnuuuuuuu" },
      { id: 2, role: "button", label: "Chinnuuuuuuu last seen today" },
      { id: 3, role: "button", label: "chinnu" },
      { id: 4, role: "button", label: "Amma" },
    ],
  };
  const out = withoutSessionText(snap, new Map([[textHash("chinnu"), "session.contact_name"]]), prefixOf(["chinnu", "session.contact_name"]));
  const labels = out.els.map((e) => e.label);
  assert.deepEqual(labels, [
    "Search or start a new chat",
    "[starts with session.contact_name]",
    "[starts with session.contact_name] last seen today",
    "[session.contact_name]",
    "Amma",
  ]);
  const table = toBudgetTable(out).text;
  assert.ok(!table.toLowerCase().includes("chinnu"), "no tag or label holds the value (R2)");
});

test("H1: a value shorter than 3 characters never prefix-matches; a multi-word value matches from a word start", () => {
  assert.equal(startsWithTags("chinnu", prefixOf(["ch", "session.x"])), "chinnu");
  assert.equal(startsWithTags("Chinnu  Kumarr (you)", prefixOf(["chinnu kumar", "session.contact_name"])),
    "[starts with session.contact_name] (you)");
  assert.equal(startsWithTags("Hi Chinnuuu", prefixOf(["chinnu", "session.contact_name"])), "Hi [starts with session.contact_name]");
  // Mid-word text is not a word start: "xchinnu" stays.
  assert.equal(startsWithTags("xchinnu", prefixOf(["chinnu", "session.contact_name"])), "xchinnu");
  // An option that starts with a value is dropped like an exact one (its place in a list would show it).
  const out = withoutSessionText(
    { page_sig: "p", url_path: "/", text_hashes: [], els: [{ id: 0, role: "combobox", label: "Pick", options: ["Chinnuuu", "Amma"] }] },
    new Map(), prefixOf(["chinnu", "session.contact_name"]),
  );
  assert.deepEqual(out.els[0]!.options, ["Amma"]);
});

test("H1: the note tells the AI to judge by the tags, not by visible text", () => {
  assert.match(SESSION_TAG_NOTE, /A field you typed shows as filled; you never see its text\. Judge by the \[session\.x\] \/ \[starts with session\.x\] tags, not by visible text\./);
});

// ── CORE3 B2: tier, new page type, page change ───────────────────────────────────────────────────────────────

const none = { ladder: false, stuck: false, newPage: false, schemaFailed: false };

test("B2: the explorer is small by default and large only on one of four triggers decided by code", () => {
  assert.deepEqual(pickTier(none), { tier: "small", why: "default" });
  assert.deepEqual(pickTier({ ...none, ladder: true }), { tier: "large", why: "ladder" });
  assert.deepEqual(pickTier({ ...none, stuck: true }), { tier: "large", why: "stuck" });
  assert.deepEqual(pickTier({ ...none, newPage: true }), { tier: "large", why: "new_page" });
  assert.deepEqual(pickTier({ ...none, schemaFailed: true }), { tier: "large", why: "schema" });
});

test("B2b: a new page type is a new page_sig on a known address with a dialog or mostly new content, not a chat switch", () => {
  const seen = new Map([["/", new Set(["a"])]]);
  const snap = (sig: string, path: string, layer = false) => ({ page_sig: sig, url_path: path, els: layer ? [{ id: 0, role: "button" as const, label: "x", layer: true as const }] : [], text_hashes: [] });
  assert.equal(newPageType(seen, snap("b", "/", true)), true, "an open dialog on a known address");
  assert.equal(newPageType(seen, snap("b", "/"), { newPage: true }), true, "most of the page is new");
  assert.equal(newPageType(seen, snap("b", "/"), { newPage: false }), false, "a chat switch: only the sig changed");
  assert.equal(newPageType(seen, snap("a", "/", true)), false, "a known page type");
  assert.equal(newPageType(seen, snap("c", "/results", true)), false, "a first visit of an address is plain navigation");
  assert.equal(newPageType(new Map(), snap("a", "/", true)), false);
});

test("D-core3-lows (B2 L-a): with no delta, a new page_sig mostly unlike the last page at that address is a new page type", () => {
  const el = (id: number, label: string) => ({ id, role: "button" as const, label });
  const mk = (sig: string, labels: string[]) => ({ page_sig: sig, url_path: "/", els: labels.map((l, i) => el(i, l)), text_hashes: [] });
  const seen = new Map([["/", new Set(["a"])]]);
  const last = mk("a", ["Home", "Inbox", "Sent", "Drafts", "Spam"]);
  assert.equal(newPageType(seen, mk("b", ["Pay", "Cancel", "Amount", "Bank", "Review"]), undefined, last), true, "most of the page is new");
  assert.equal(newPageType(seen, mk("b", ["Home", "Inbox", "Sent", "Drafts", "Trash"]), undefined, last), false, "only one row changed");
  assert.equal(newPageType(seen, mk("b", ["Pay", "Cancel", "Amount", "Bank", "Review"])), false, "nothing to compare with");
  assert.equal(newPageType(seen, mk("a", ["Pay", "Cancel", "Amount", "Bank", "Review"]), undefined, last), false, "a page_sig seen before");
  assert.equal(newPageType(seen, mk("b", ["Pay", "Cancel", "Amount", "Bank", "Review"]), { newPage: false }, last), false, "a delta, when there is one, decides");
});

test("D-core3-lows (B2 L-c): a call that reaches the memory after the run ended writes nothing that is kept", () => {
  const id = "late-run-1";
  memOf(id).stuck = true;
  assert.equal(memOf(id).stuck, true, "a live run keeps its memory");
  forgetRun(id);
  const late = memOf(id);
  late.stuck = true;
  late.convs.set("goal", {} as never);
  assert.equal(memOf(id).stuck, false, "the late write was not kept");
  assert.equal(memOf(id).convs.size, 0);
  // The set of ended runs is bounded (like the LRU of runs): after many ends the oldest id is forgotten, memory stays small.
  for (let i = 0; i < 60; i++) forgetRun(`late-run-x${i}`);
  memOf(id).stuck = true;
  assert.equal(memOf(id).stuck, true, "the oldest ended id fell out of the bounded set");
  forgetRun(id);
});

test("B2b: the history is capped in tokens, not in messages", () => {
  const small = [{ role: "user" as const, content: "x".repeat(400) }];
  assert.equal(overHistoryCap(small), false);
  const big = Array.from({ length: 3 }, () => ({ role: "user" as const, content: "x".repeat(MAX_HISTORY_TOKENS * 2) }));
  assert.equal(overHistoryCap(big), true);
});

test("B2b: a table with an open dialog is sent whole (the section lines carry the dialog)", () => {
  const rows = Array.from({ length: 30 }, (_, i) => `[${i}] link "Clip number ${i} with a long title"`);
  const prev = new Map(rows.map((l, i) => [i, l] as const));
  const table = ["page_sig: s  url_path: /", "open dialog / new elements (on top of the page; act here first):", '[30] button "Close" new', "rest of the page:", ...rows.slice(1)].join("\n");
  assert.equal(diffTable(prev, table), undefined);
});

test("B2: the page change lists only rows that are new or differ, the ids that went away, and no unchanged row", () => {
  const rows = Array.from({ length: 30 }, (_, i) => `[${i}] link "Clip number ${i} with a long title"`);
  const before = ["page_sig: s  url_path: /", ...rows, '[30] textbox "Search" state=empty'];
  const after = ["page_sig: s  url_path: /", "since your last action: nothing new appeared, 1 element(s) went away.", ...rows.slice(0, 29), '[29] textbox "Search" state=filled'];
  const prev = new Map<number, string>();
  for (const l of before) { const m = /^\[(\d+)\] /.exec(l); if (m) prev.set(Number(m[1]), l); }
  const d = diffTable(prev, after.join("\n"))!;
  assert.ok(d.startsWith(DIFF_MARK));
  assert.match(d, /\[29\] textbox "Search" state=filled/);
  assert.match(d, /no longer shown: 30/);
  assert.doesNotMatch(d, /Clip number 5 /, "an unchanged row is not sent again");
  assert.equal(diffTable(prev, ["page_sig: s  url_path: /", '[0] link "x"'].join("\n")), undefined, "a diff that is not smaller is not used");
});

test("FAST-LEARN C6 (review): a page change keeps the off-screen line; a control that scrolled off is not 'no longer shown'", () => {
  // A TYPE scrolls the page: the Save button and the far texts are now below the fold. The page_sig does not change
  // (scrolling is not another page), so the chat sends a diff: it must carry the new off-screen line, and the button
  // that only scrolled off (its id still works) must not be reported as gone.
  const els: Snapshot["els"] = [
    { id: 0, role: "textbox", label: "Search", state: "empty" },
    ...Array.from({ length: 30 }, (_, i) => ({ id: 1 + i, role: "link" as const, label: `Clip number ${i} with a long title` })),
    { id: 31, role: "button", label: "Save" },
    { id: 32, role: "button", label: "Remove" },
  ];
  const before: Snapshot = { page_sig: "s", url_path: "/", text_hashes: [], els };
  const after: Snapshot = { ...before, els: els.filter((e) => e.id !== 32).map((e) => (e.id === 0 ? { ...e, state: "filled" as const } : e.id >= 25 ? { ...e, off: true as const } : e)) };
  const prev = new Map<number, string>();
  for (const l of toBudgetTable(before).text.split("\n")) { const m = /^\[(\d+)\] /.exec(l); if (m) prev.set(Number(m[1]), l); }
  const d = diffTable(prev, toBudgetTable(after).text)!;
  assert.ok(d, "a diff is sent");
  assert.match(d, /^off-screen .*\[31\] button "Save"/m, "the off-screen line (with the control's id) is part of the diff");
  const gone = /no longer shown: (.*)/.exec(d)?.[1]?.split(", ").map(Number) ?? [];
  assert.ok(!gone.includes(31), "a control that only scrolled off is not reported as gone");
  assert.ok(gone.includes(32), "a control that really went away is");
});

test("B2 L-d: a host that escalated twice starts large (why host); a ladder, STUCK or schema reason keeps its own name", () => {
  assert.deepEqual(pickTier({ ...none, hostLarge: true }), { tier: "large", why: "host" });
  assert.deepEqual(pickTier({ ...none, hostLarge: false }), { tier: "small", why: "default" });
  assert.deepEqual(pickTier({ ...none, hostLarge: true, stuck: true }), { tier: "large", why: "stuck" });
});
