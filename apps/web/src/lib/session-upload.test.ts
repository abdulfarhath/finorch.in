/** Session upload type check (FX4.5 c) and C3a (D-157): CSV by name and UTF-8 text bytes. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { UploadError, readUpload, sniffMime } from "./session-upload";

test("pdf, png, jpg by magic bytes; csv only with a .csv name and text bytes", () => {
  assert.equal(sniffMime(Buffer.from("%PDF-1.7 x")), "application/pdf");
  assert.equal(sniffMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  const csv = Buffer.from("\uFEFFname,amount\r\nCash,-1.00\r\n", "utf8");
  assert.equal(sniffMime(csv, "tally-ledgers-2026-12-06.csv"), "text/csv");
  assert.equal(sniffMime(csv, "notes.txt"), null, "not a .csv name");
  assert.equal(sniffMime(Buffer.from([0x61, 0x00, 0x62]), "x.csv"), null, "NUL byte");
  assert.equal(sniffMime(Buffer.from([0x61, 0xc3, 0x28]), "x.csv"), null, "not UTF-8");
});

test("readUpload takes a CSV file and refuses other text", async () => {
  const r = await readUpload(new File(["name\r\nCash\r\n"], "tally-ledgers-2026-12-06.csv", { type: "text/csv" }));
  assert.equal(r.mime, "text/csv");
  await assert.rejects(readUpload(new File(["<html>"], "page.html")), (e: unknown) => e instanceof UploadError && /PDF, PNG, JPG or CSV/.test(e.message));
});
