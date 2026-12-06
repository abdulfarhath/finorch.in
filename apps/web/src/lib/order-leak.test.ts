/**
 * Bug of 6 Dec 2026: order 1 "play husn song on youtube" left session.search_query = "husn song" (from your order).
 * Order 2 "open whatsapp and send msg to chinnu saying hi" started a new training run in the same session; the
 * explorer saw the value as filled and typed "husn song" in the WhatsApp search, and the page text guard hid that
 * text, so the AI could not see why no chat matched.
 * Fix: values an earlier order gave are emptied at the next run start (forgetOrderValues); hidden page text is shown
 * as the value's name, not removed. CORE2-1 replaced the emptying: a value belongs to its order's run (run_values), so
 * there is nothing to forget; the task-only word list now only keeps such old session values out of the profile (0021).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { textHash, type Snapshot } from "@orchesh/snapshot";
import { withoutSessionText } from "./engine/explorer";
import { askAnswerSource, FROM_ORDER, staleOrderNames } from "./sessions";

test("a value an earlier order gave is stale; typed, file and empty values are not", () => {
  const rows = [
    { name: "session.search_query", label: `Search${FROM_ORDER}`, source: "ai_ask" as const, filled: true },
    { name: "session.full_name", label: "Full name", source: "ai_ask" as const, filled: true }, // the user typed it
    { name: "session.pan", label: "PAN", source: "upload" as const, filled: true }, // from a file
    { name: "session.city", label: `City${FROM_ORDER}`, source: "ai_ask" as const, filled: false }, // already empty
  ];
  assert.deepEqual(staleOrderNames(rows), ["session.search_query"]);
});

test("L2: free text the user typed on an ASK is stale; validated, identity, typed-elsewhere and file values are not", () => {
  const ask = (name: string, label = "x", filled = true) => ({ name, label, source: "ai_ask" as const, filled });
  const stale = [
    ask("session.search_query", "Search"), // the 6 Dec case: "chinnu" typed for "Search"
    ask("session.contact_name", "Contact"),
    ask("session.message", "Message"),
    ask("session.chat_name_2", "Chat"),
  ];
  const kept = [
    ask("session.query", "Query", false), // already empty
    // a validator: PAN, GSTIN, email, phone, IFSC, PIN, date
    ask("session.pan"), ask("session.promoter_gstin"), ask("session.email"), ask("session.phone"), ask("session.bank_ifsc"),
    ask("session.address_pincode"), ask("session.dob"), ask("session.mobile_2"),
    // personal identity a user expects to keep, also with a prefix or a number
    ask("session.full_name"), ask("session.signatory_full_name"), ask("session.promoter2_first_name"), ask("session.last_name"),
    ask("session.legal_name"), ask("session.trade_name"), ask("session.father_name"), ask("session.address"),
    ask("session.address_line1"), ask("session.address_city"), ask("session.city"), ask("session.state"), ask("session.gender"),
    ask("session.aadhaar"), ask("session.bank_account"), ask("session.full_name_2"),
    // not an ASK answer
    { name: "session.search_term", label: "Search", source: "you" as const, filled: true },
    { name: "session.notes", label: "Notes", source: "upload" as const, filled: true },
  ];
  assert.deepEqual(staleOrderNames([...stale, ...kept]), stale.map((r) => r.name));
  // A value from the order is stale even with a validator or an identity name (it belongs to that order only).
  assert.deepEqual(staleOrderNames([ask("session.pan", `PAN${FROM_ORDER}`), ask("session.full_name", `Full name${FROM_ORDER}`)]),
    ["session.pan", "session.full_name"]);
});

test("L2: an answer to the AI's ASK keeps source ai_ask (DATA_MODEL §3); any other typed value is 'you'", () => {
  assert.deepEqual(askAnswerSource({ source: "ai_ask", label: "Search" }), { source: "ai_ask" });
  // An order value the user types again is the user's answer now, not the order's: the label loses the order mark.
  assert.deepEqual(askAnswerSource({ source: "ai_ask", label: `PAN${FROM_ORDER}` }), { source: "ai_ask", label: "PAN" });
  assert.deepEqual(askAnswerSource({ source: "you", label: "Search" }), { source: "you" });
  assert.deepEqual(askAnswerSource({ source: "upload", label: "PAN" }), { source: "you" });
  assert.deepEqual(askAnswerSource(undefined), { source: "you" });
});

test("page text equal to a session value shows as the value name, not as a blank", () => {
  const snap = {
    els: [
      { id: "e1", role: "textbox", label: "husn song" },
      { id: "e2", role: "combobox", label: "Sort", selected: "husn song", options: ["Newest", "husn song"] },
      { id: "e3", role: "button", label: "Search" },
    ],
  } as unknown as Snapshot;
  const out = withoutSessionText(snap, new Map([[textHash("husn song"), "session.search_query"]]));
  const els = out.els as unknown as { label?: string; selected?: string; options?: string[] }[];
  assert.equal(els[0]!.label, "[session.search_query]");
  assert.equal(els[1]!.selected, "[session.search_query]");
  // An option equal to the value is dropped, not tagged: its place in an ordered list would show it (R7 review nit).
  assert.deepEqual(els[1]!.options, ["Newest"]);
  assert.equal(els[2]!.label, "Search");
  assert.ok(!JSON.stringify(out).includes("husn song"), "the value itself never reaches the AI (R2)");
});

test("R3: identity values a CA firm keeps stay; only task-only free text is wiped", () => {
  const ask = (name: string, label = "x") => ({ name, label, source: "ai_ask" as const, filled: true });
  const kept = [
    "session.name", "session.applicant_name", "session.company_name", "session.business_name", "session.fathers_name",
    "session.date_of_birth", "session.account_number", "session.username", "session.designation",
  ].map((n) => ask(n));
  const wiped = [
    "session.search_query", "session.message_text", "session.contact_name", "session.recipient", "session.keyword",
    "session.msg", "session.note", "session.comments", "session.send_to", "session.email_subject", "session.mail_body",
    "session.chat", "session.search_term_2",
  ].map((n) => ask(n));
  assert.deepEqual(staleOrderNames([...kept, ...wiped]), wiped.map((r) => r.name));
  // Whole words only: "contacted_by", "textile_unit", "notebook_id", "history" hold no task-only word.
  assert.deepEqual(staleOrderNames(["session.contacted_by", "session.textile_unit", "session.notebook_id", "session.history"].map((n) => ask(n))), []);
});

test("CORE2-1 (0021): the migration keeps the same task-only words out of the profile as TASK_ONLY_WORDS", async () => {
  const { readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");
  const { TASK_ONLY_WORDS } = await import("./sessions");
  const sql = readFileSync(resolve(import.meta.dirname, "../../../../packages/db/migrations/0021_run_values.sql"), "utf8");
  const m = /\(\^\|_\)\(([a-z|]+)\)\(_\|\$\)/.exec(sql);
  assert.ok(m, "the migration has the task-only word pattern");
  assert.deepEqual(m[1]!.split("|").sort(), [...TASK_ONLY_WORDS].sort());
  // A value an order gave (old label mark) is never moved to the profile either.
  assert.ok(sql.includes(`NOT LIKE '%${FROM_ORDER}'`));
});
