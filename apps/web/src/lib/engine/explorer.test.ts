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
import { explorerVars, SESSION_TAG_NOTE, startsWithTags, valueNamesBlock, withoutSessionText } from "./explorer";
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
