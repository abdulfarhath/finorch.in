/**
 * Bug of 6 Dec 2026 (run 01a247d2, "message hi to chinnuuuu on whatsapp"): the AI typed session.search_query in the
 * WhatsApp search, the chat row whose name equals the typed text showed as "[session.search_query]", and the prompt
 * never said what that tag means. The AI clicked a near-name row ("... Chinna") and then gave up.
 * Fix: a code-built note after the value names says what "[session.x]" in the page table means (value never sent, R2).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { textHash, toBudgetTable, type Snapshot } from "@orchesh/snapshot";
import { explorerVars, SESSION_TAG_NOTE, valueNamesBlock, withoutSessionText } from "./explorer";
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
