/** D-156, D-169: the connectors catalog is app accounts only (as in Claude), valid, unique, and in plain screen words. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as shared from "./connectors.ts";
import { CONNECTOR_GROUPS, CONNECTOR_TERMS, CONNECTORS, TALLY_TERMS, canConnect, connectorById, zConnector } from "./connectors.ts";

// The same banned screen words as terms.test.ts (kept in step by hand: a short list).
const BANNED = ["commander", "officer", "soldier", "skill", "skills", "session", "sessions", "gate", "gates", "sign", "signed",
  "draft", "drafts", "version", "versions", "mission", "missions", "orchesh"];
const ALLOWED = [/\bsign (in|out|up)\b/g];
const bannedIn = (s: string) => {
  let t = s.toLowerCase();
  for (const re of ALLOWED) t = t.replace(re, " ");
  return BANNED.filter((w) => new RegExp(`\\b${w}\\b`).test(t));
};

/** D-169: the owner's keep list. Ids of connectors other lanes build (gmail, google-drive, outlook, onedrive, zoho-books) never change. */
const KEEP = [
  "gmail", "outlook", "google-calendar", "google-contacts", "microsoft-contacts",
  "google-drive", "onedrive", "dropbox",
  "tally", "zoho-books", "quickbooks", "xero",
  "zoho-crm", "hubspot", "salesforce",
  "slack", "teams",
  "notion",
  "mcp",
];

/** D-169: websites and non-connectors. The extension does websites; partner APIs wait in docs/product/CONNECTORS.md. */
const GONE = [
  "gst", "e-invoice", "e-way-bill", "income-tax", "traces", "mca", "epfo", "busy-marg", "bank-statements", "bank-api",
  "digilocker", "pan-gstin-check", "razorpay", "cashfree", "telegram", "box", "airtable", "trello", "asana", "clickup",
  "jira", "database", "webhook", "browser", "uploads", "whatsapp-business", "local-folder",
];

test("D-169: the catalog is exactly the keep list (app accounts only)", () => {
  assert.deepEqual(CONNECTORS.map((x) => x.id).sort(), [...KEEP].sort());
  for (const id of GONE) assert.equal(connectorById(id), undefined, `${id} is not a connector`);
  const names = CONNECTORS.map((x) => `${x.name} ${x.how}`).join(" ");
  assert.doesNotMatch(names, /\b(GST|e-Invoice|e-Way|Income tax|TRACES|MCA21|EPFO|DigiLocker|Razorpay|Telegram|Webhook|Postgres|website)\b/i);
});

test("every connector parses, has a unique id and a known group; every group has a connector", () => {
  const ids = new Set<string>();
  for (const x of CONNECTORS) {
    assert.ok(zConnector.safeParse(x).success, `${x.id} parses`);
    assert.ok(!ids.has(x.id), `${x.id} is unique`);
    ids.add(x.id);
  }
  for (const g of CONNECTOR_GROUPS) assert.ok(CONNECTORS.some((x) => x.group === g.id), `${g.id} has connectors`);
  assert.equal(connectorById("nope"), undefined);
});

test("D-169: groups by kind of app", () => {
  assert.deepEqual(CONNECTOR_GROUPS.map((g) => g.name), ["Mail, calendar and contacts", "Files", "Accounting", "CRM", "Team chat", "Notes", "Custom"]);
  const groupOf = (id: string) => connectorById(id)?.group;
  assert.equal(groupOf("slack"), "chat");
  assert.equal(groupOf("notion"), "notes");
  assert.equal(groupOf("hubspot"), "crm");
  assert.equal(groupOf("mcp"), "any");
});

test("D-169: no 'notify me' and no state words except 'not set up'", () => {
  const all = JSON.stringify(Object.values(CONNECTOR_TERMS).map((v) => (typeof v === "function" ? (v as (...a: unknown[]) => string)("x", "y") : v)));
  assert.doesNotMatch(all, /notify/i);
  assert.equal(CONNECTOR_TERMS.notSetUp, "not set up");
  assert.ok(!("state" in CONNECTOR_TERMS), "no state chip words");
  assert.ok(!("canNotify" in shared) && !("notifiable" in shared), "the notify helpers are gone");
  const terms = readFileSync(new URL("./terms.ts", import.meta.url), "utf8");
  assert.doesNotMatch(terms, /notify me/i, "terms.ts has no notify me");
});

test("connector words are plain screen words (no banned word)", () => {
  const words = [
    ...CONNECTORS.flatMap((x) => [x.name, x.how]),
    ...CONNECTOR_GROUPS.map((g) => g.name),
    ...Object.values(CONNECTOR_TERMS).map((v) => (typeof v === "function" ? (v as (...a: unknown[]) => string)("x") : v)),
    ...Object.values(TALLY_TERMS).flatMap((v) => (typeof v === "string" ? [v] : typeof v === "function" ? [] : Object.values(v))),
    TALLY_TERMS.ok(2), TALLY_TERMS.saved("file.tally_ledgers", 3, ["name", "group"]),
  ];
  assert.deepEqual(words.flatMap((w) => bannedIn(w).map((b) => `"${b}" in "${w}"`)), []);
});

test("C3a: TallyPrime is on your computer and the only local [connect]", () => {
  const t = connectorById("tally")!;
  assert.equal(t.state, "local");
  assert.equal(canConnect(t), true);
  assert.deepEqual(CONNECTORS.filter(canConnect).map((x) => x.id), ["tally"]);
});

test("C3a: Tally words name the way to turn on its HTTP server and say read only", () => {
  assert.match(TALLY_TERMS.error.not_reachable, /Tally is not open/);
  assert.match(TALLY_TERMS.error.not_reachable, /F1 Help > Settings > Connectivity/);
  assert.match(TALLY_TERMS.ask.lead, /never changes/i);
  assert.equal(TALLY_TERMS.saved("file.tally_ledgers", 3, ["name", "group"]), "Saved file.tally_ledgers: 3 rows. Columns: name, group.");
});

test("D-163, D-172: Zoho Books and Zoho CRM are built (OAuth account links), read only, no extension connect", () => {
  for (const id of ["zoho-books", "zoho-crm"]) {
    const z = connectorById(id)!;
    assert.equal(z.state, "connected", `${id}: the code is built`);
    assert.equal(canConnect(z), false, `${id}: its [connect] is the OAuth link (env set), not the extension`);
    assert.match(z.how, /Read only/);
  }
});
