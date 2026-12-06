/** D-156: the connectors catalog is valid, unique, in known groups, and its words are plain screen words. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONNECTOR_GROUPS, CONNECTOR_TERMS, CONNECTORS, TALLY_TERMS, canConnect, canNotify, connectorById, zConnector } from "./connectors.ts";

// The same banned screen words as terms.test.ts (kept in step by hand: a short list).
const BANNED = ["commander", "officer", "soldier", "skill", "skills", "session", "sessions", "gate", "gates", "sign", "signed",
  "draft", "drafts", "version", "versions", "mission", "missions", "orchesh"];
const ALLOWED = [/\bsign (in|out|up)\b/g];
const bannedIn = (s: string) => {
  let t = s.toLowerCase();
  for (const re of ALLOWED) t = t.replace(re, " ");
  return BANNED.filter((w) => new RegExp(`\\b${w}\\b`).test(t));
};

test("every connector parses, has a unique id and a known group", () => {
  const ids = new Set<string>();
  for (const x of CONNECTORS) {
    assert.ok(zConnector.safeParse(x).success, `${x.id} parses`);
    assert.ok(!ids.has(x.id), `${x.id} is unique`);
    ids.add(x.id);
  }
  for (const g of CONNECTOR_GROUPS) assert.ok(CONNECTORS.some((x) => x.group === g.id), `${g.id} has connectors`);
});

test("what works today is connected: the browser extension and uploads", () => {
  assert.deepEqual(CONNECTORS.filter((x) => x.state === "connected").map((x) => x.id).sort(), ["browser", "uploads"]);
  assert.equal(connectorById("gst")?.state, "browser");
  assert.equal(connectorById("nope"), undefined);
});

test("notify me only for connectors that do not work yet", () => {
  assert.equal(canNotify(connectorById("gmail")!), true);
  assert.equal(canNotify(connectorById("income-tax")!), true);
  assert.equal(canNotify(connectorById("browser")!), false);
  assert.equal(canNotify(connectorById("traces")!), false);
});

test("connector words are plain screen words (no banned word)", () => {
  const words = [
    ...CONNECTORS.flatMap((x) => [x.name, x.how]),
    ...CONNECTOR_GROUPS.map((g) => g.name),
    ...Object.values(CONNECTOR_TERMS).flatMap((v) => (typeof v === "function" ? [v("x")] : typeof v === "string" ? [v] : Object.values(v))),
    ...Object.values(TALLY_TERMS).flatMap((v) => (typeof v === "string" ? [v] : typeof v === "function" ? [] : Object.values(v))),
    TALLY_TERMS.ok(2), TALLY_TERMS.saved("file.tally_ledgers", 3, ["name", "group"]),
  ];
  assert.deepEqual(words.flatMap((w) => bannedIn(w).map((b) => `"${b}" in "${w}"`)), []);
});

test("payment connectors never pay", () => {
  for (const id of ["razorpay", "cashfree"]) assert.match(connectorById(id)!.how, /never pays/);
});

test("notifiable: only a catalog id that does not work yet passes (input from the browser)", async () => {
  const { notifiable } = await import("./connectors.ts");
  assert.equal(notifiable("gmail")?.id, "gmail");
  assert.equal(notifiable("browser"), undefined, "works already");
  assert.equal(notifiable("traces"), undefined, "works in your tab");
  assert.equal(notifiable("no-such-app"), undefined);
  assert.equal(notifiable("Gmail"), undefined, "wrong shape");
  assert.equal(notifiable(42), undefined);
  assert.equal(notifiable({ id: "gmail" }), undefined);
});

test("C3a: TallyPrime is on your computer, has a [connect] and no notify me", () => {
  const t = connectorById("tally")!;
  assert.equal(t.state, "local");
  assert.equal(canConnect(t), true);
  assert.equal(canNotify(t), false);
  assert.deepEqual(CONNECTORS.filter(canConnect).map((x) => x.id), ["tally"]);
  assert.equal(CONNECTOR_TERMS.state.local, "on your computer");
});

test("C3a: Tally words name the way to turn on its HTTP server and say read only", () => {
  assert.match(TALLY_TERMS.error.not_reachable, /Tally is not open/);
  assert.match(TALLY_TERMS.error.not_reachable, /F1 Help > Settings > Connectivity/);
  assert.match(TALLY_TERMS.ask.lead, /never changes/i);
  assert.equal(TALLY_TERMS.saved("file.tally_ledgers", 3, ["name", "group"]), "Saved file.tally_ledgers: 3 rows. Columns: name, group.");
});

test("D-163: Zoho Books is an account link: no notify me, no local connect, read only, its own chip words", () => {
  const z = connectorById("zoho-books")!;
  assert.equal(z.state, "account");
  assert.equal(canNotify(z), false);
  assert.equal(canConnect(z), false, "its [connect] is the OAuth link (env set), not the extension");
  assert.match(z.how, /Read only/);
  assert.equal(CONNECTOR_TERMS.state.account, "link your account");
  assert.equal(CONNECTOR_TERMS.notSetUp, "not set up yet");
});
