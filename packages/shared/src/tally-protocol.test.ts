/** C3a (D-157): the TallyPrime frames between the app page and the extension are schema-checked on both sides. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { tallyFileName, zTallyExport, zTallyExportReply, zTallyTest, zTallyTestReply } from "./ext-protocol.ts";

test("tally_test is a bare frame", () => {
  assert.ok(zTallyTest.safeParse({ t: "tally_test" }).success);
  assert.equal(zTallyTest.safeParse({ t: "tally_test", body: "<ENVELOPE/>" }).success, false, "no request body can ride along");
});

test("tally_export: only the three read kinds; the day book needs a real range of at most 366 days", () => {
  assert.ok(zTallyExport.safeParse({ t: "tally_export", kind: "ledgers" }).success);
  assert.ok(zTallyExport.safeParse({ t: "tally_export", kind: "companies" }).success);
  assert.ok(zTallyExport.safeParse({ t: "tally_export", kind: "daybook", from: "2026-04-01", to: "2026-04-30" }).success);
  assert.ok(zTallyExport.safeParse({ t: "tally_export", kind: "daybook", from: "2024-01-01", to: "2024-12-31" }).success, "a leap year");
  for (const bad of [
    { t: "tally_export", kind: "vouchers_create" },
    { t: "tally_export", kind: "import" },
    { t: "tally_export", kind: "daybook" },
    { t: "tally_export", kind: "daybook", from: "2026-04-30", to: "2026-04-01" },
    { t: "tally_export", kind: "daybook", from: "2025-01-01", to: "2026-01-02" },
    { t: "tally_export", kind: "daybook", from: "2026-02-30", to: "2026-03-01" },
    { t: "tally_export", kind: "ledgers", from: "2026-04-01" },
    { t: "tally_export", kind: "ledgers", xml: "<ENVELOPE/>" },
  ]) assert.equal(zTallyExport.safeParse(bad).success, false, JSON.stringify(bad));
});

test("replies: a test says a count only; an export carries a CSV file with its name, rows and columns", () => {
  assert.ok(zTallyTestReply.safeParse({ ok: true, companies: 2 }).success);
  assert.ok(zTallyTestReply.safeParse({ ok: false, error: "not_reachable" }).success);
  assert.equal(zTallyTestReply.safeParse({ ok: true, companies: 2, names: ["Demo Co"] }).success, false, "no company names");
  assert.equal(zTallyTestReply.safeParse({ ok: false, error: "boom" }).success, false);
  const file = { name: tallyFileName("ledgers"), file_name: "tally-ledgers-2026-12-06.csv", csv: "\uFEFFname\r\n", rows: 0, columns: ["name"] };
  assert.equal(file.name, "file.tally_ledgers");
  assert.ok(zTallyExportReply.safeParse({ ok: true, file }).success);
  assert.ok(zTallyExportReply.safeParse({ ok: true, file: { ...file, file_name: "tally-daybook-2026-04-01-2026-04-30.csv" } }).success);
  assert.equal(zTallyExportReply.safeParse({ ok: true, file: { ...file, file_name: "../x.csv" } }).success, false);
  assert.equal(zTallyExportReply.safeParse({ ok: true, file: { ...file, columns: ["Opening Balance"] } }).success, false);
});
