/** Session upload type check (FX4.5 c) and C3a (D-157): CSV by name and UTF-8 text bytes. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { DOCX_MIME, FILE_MAX_BYTES, UploadError, XLSX_MIME, checkFileBytes, readUpload, sniffMime, sniffStoredMime } from "./session-upload";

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
  await assert.rejects(readUpload(new File(["<html>"], "page.html")), (e: unknown) => e instanceof UploadError && /PDF, PNG, JPG, CSV or XLSX/.test(e.message));
});

test("readUpload takes an XLSX (zip with xl/ part) and still refuses docx", async () => {
  const zip = (part: string) => Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from(`..[Content_Types].xml..${part}..`, "latin1")]);
  const r = await readUpload(new File([new Uint8Array(zip("xl/workbook.xml"))], "clients.xlsx"));
  assert.equal(r.mime, XLSX_MIME);
  await assert.rejects(readUpload(new File([new Uint8Array(zip("word/document.xml"))], "a.docx")), (e: unknown) => e instanceof UploadError);
});

test("D-160: connector files: gif, webp, txt, xlsx, docx by bytes; the user upload list stays pdf, png, jpg, csv", () => {
  const zip = (part: string) => Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from(`..[Content_Types].xml..${part}..`, "latin1")]);
  assert.equal(sniffStoredMime(Buffer.from("GIF89a...")), "image/gif");
  assert.equal(sniffStoredMime(Buffer.from("RIFF\0\0\0\0WEBPVP8 ")), "image/webp");
  assert.equal(sniffStoredMime(zip("xl/workbook.xml"), "a"), XLSX_MIME);
  assert.equal(sniffStoredMime(zip("word/document.xml"), "a.xlsx"), DOCX_MIME, "the bytes win over the name");
  assert.equal(sniffStoredMime(zip("ppt/slides/slide1.xml")), null, "pptx is not on the list");
  assert.equal(sniffStoredMime(Buffer.from("hi"), "a.txt"), "text/plain");
  assert.equal(sniffStoredMime(Buffer.from("hi"), "a", "text/plain; charset=utf-8"), "text/plain");
  assert.equal(sniffStoredMime(Buffer.from("a,b"), "a", "text/csv"), "text/csv");
  assert.equal(sniffStoredMime(Buffer.from("<html>"), "a.html", "text/html"), null);
  assert.equal(sniffStoredMime(Buffer.from([0x61, 0x00]), "a.txt"), null, "NUL byte");
  assert.equal(sniffMime(Buffer.from("GIF89a")), null, "the upload list did not change");
  assert.equal(sniffMime(Buffer.from("hi"), "a.txt"), null);
});

test("D-160: checkFileBytes: empty, over 10 MB and other types are refused", () => {
  assert.equal(checkFileBytes(new Uint8Array(Buffer.from("%PDF-1.7")), "a.pdf").mime, "application/pdf");
  assert.throws(() => checkFileBytes(new Uint8Array(0), "a.pdf"), /empty/);
  assert.throws(() => checkFileBytes(new Uint8Array(FILE_MAX_BYTES + 1), "a.pdf"), /larger than 10 MB/);
  assert.throws(() => checkFileBytes(Buffer.from("<svg/>"), "a.svg", "image/svg+xml"), (e: unknown) => e instanceof UploadError && /XLSX or DOCX/.test(e.message));
});
