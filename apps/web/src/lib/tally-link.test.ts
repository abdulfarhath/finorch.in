/** C3a (D-157): the app page's side of TallyPrime: replies checked with zod; only name, rows and columns come back. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { connectTally, exportTallyToSession, tallyConnectLine, tallySummaryLine } from "./tally-link";

const EXT = "abcdefghijklmnopabcdefghijklmnop";
const FILE = { name: "file.tally_ledgers", file_name: "tally-ledgers-2026-12-06.csv", csv: "\uFEFFname,group\r\nCash,Cash-in-Hand\r\n", rows: 1, columns: ["name", "group"] };

test("connect: the extension's answer in plain words; no extension or a bad answer = no_extension", async () => {
  const sent: unknown[] = [];
  const ok = await connectTally(EXT, async (_id, m) => (sent.push(m), { ok: true, companies: 2 }));
  assert.deepEqual(sent, [{ t: "tally_test" }]);
  assert.deepEqual(ok, { ok: true, companies: 2 });
  assert.equal(tallyConnectLine(ok), "Connected to TallyPrime. Open companies: 2.");
  const off = await connectTally(EXT, async () => ({ ok: false, error: "not_reachable" }));
  assert.match(tallyConnectLine(off), /Tally is not open, or the HTTP server is off in Tally/);
  assert.deepEqual(await connectTally(null, async () => ({ ok: true, companies: 1 })), { ok: false, error: "no_extension" });
  assert.deepEqual(await connectTally(EXT, async () => { throw new Error("Could not establish connection"); }), { ok: false, error: "no_extension" });
  assert.deepEqual(await connectTally(EXT, async () => ({ ok: true, companies: 1, names: ["Demo"] })), { ok: false, error: "no_extension" });
});

test("export: the CSV goes to the session files upload; the AI summary holds no value", async () => {
  const ups: { sessionId: string; name: string; file: File }[] = [];
  const r = await exportTallyToSession(EXT, "0190a0b0-0000-7000-8000-000000000001", { kind: "ledgers" }, {
    send: async (_id, m) => (assert.deepEqual(m, { t: "tally_export", kind: "ledgers" }), { ok: true, file: FILE }),
    upload: async (sessionId, name, file) => (ups.push({ sessionId, name, file }), true),
  });
  assert.deepEqual(r, { ok: true, summary: { name: "file.tally_ledgers", rows: 1, columns: ["name", "group"] } });
  assert.equal(ups[0].name, "file.tally_ledgers");
  assert.equal(ups[0].file.name, "tally-ledgers-2026-12-06.csv");
  assert.deepEqual(Buffer.from(await ups[0].file.arrayBuffer()), Buffer.from(FILE.csv, "utf8"), "same bytes, BOM kept");
  assert.ok(r.ok);
  const line = tallySummaryLine(r.summary);
  assert.equal(line, "Saved file.tally_ledgers: 1 rows. Columns: name, group.");
  assert.doesNotMatch(JSON.stringify(r) + line, /Cash/, "no value in what the AI may read");
});

test("export: a bad request never reaches the extension; refusals and failed uploads are plain errors", async () => {
  let sent = 0;
  const send = async () => (sent++, { ok: true, file: FILE });
  assert.deepEqual(await exportTallyToSession(EXT, "s", { kind: "daybook" }, { send, upload: async () => true }), { ok: false, error: "bad_reply" });
  assert.equal(sent, 0);
  assert.deepEqual(await exportTallyToSession(EXT, "s", { kind: "ledgers" }, { send: async () => ({ ok: false, error: "no_permission" }), upload: async () => true }), { ok: false, error: "no_permission" });
  assert.deepEqual(await exportTallyToSession(EXT, "s", { kind: "ledgers" }, { send, upload: async () => false }), { ok: false, error: "upload_failed" });
});
