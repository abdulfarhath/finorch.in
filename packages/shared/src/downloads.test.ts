/** D-158 (P5b): the download filter (type, size), the byte check, the AI line (names only) and the frame schemas. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  aiFileName, bytesMatchType, checkDownload, cleanFileName, DOWNLOAD_MAX_BYTES, downloadAiLine, downloadSkipAiLine, downloadTypeOf,
  stepWord, zAppDownloadsMessage, zDownloadHeaders, zDownloadsReply,
} from "./downloads.ts";
import { zAppDownloadsMessage as fromIndex } from "./index.ts";

test("type from the extension, else from the mime type; other types are not kept", () => {
  assert.equal(downloadTypeOf("receipt.PDF"), "pdf");
  assert.equal(downloadTypeOf("C:\\Users\\x\\Downloads\\photo.jpeg"), "jpeg");
  assert.equal(downloadTypeOf("/home/x/scan.jpg"), "jpeg");
  assert.equal(downloadTypeOf("list.csv"), "csv");
  assert.equal(downloadTypeOf("book.xlsx"), "xlsx");
  assert.equal(downloadTypeOf("all.zip"), "zip");
  assert.equal(downloadTypeOf("shot.png"), "png");
  assert.equal(downloadTypeOf("download", "application/pdf; charset=binary"), "pdf");
  assert.equal(downloadTypeOf("setup.exe", "application/pdf"), null, "a named extension wins over the mime type");
  assert.equal(downloadTypeOf("page.html"), null);
  assert.equal(downloadTypeOf("old.xls"), null);
  assert.equal(downloadTypeOf("noext"), null);
});

test("checkDownload: kept types up to the size cap; unknown size is read and checked later", () => {
  assert.deepEqual(checkDownload({ filename: "/d/receipt.pdf", fileSize: 1200 }), { ok: true, type: "pdf", name: "receipt.pdf" });
  assert.deepEqual(checkDownload({ filename: "/d/receipt.pdf", fileSize: -1, totalBytes: 0 }), { ok: true, type: "pdf", name: "receipt.pdf" });
  assert.deepEqual(checkDownload({ filename: "/d/big.zip", fileSize: DOWNLOAD_MAX_BYTES + 1 }), { ok: false, skip: "file_size" });
  assert.deepEqual(checkDownload({ filename: "/d/big.zip", totalBytes: DOWNLOAD_MAX_BYTES }), { ok: true, type: "zip", name: "big.zip" });
  assert.deepEqual(checkDownload({ filename: "/d/run.exe", fileSize: 10 }), { ok: false, skip: "file_type" });
  assert.deepEqual(checkDownload({ filename: "/d/", fileSize: 10 }), { ok: false, skip: "file_type" });
});

test("cleanFileName: base name, no control or path signs, long names keep the extension", () => {
  assert.equal(cleanFileName("../../etc/pass\u0000wd.pdf"), "passwd.pdf");
  assert.equal(cleanFileName("a  \t b?.pdf"), "a b.pdf");
  assert.equal(cleanFileName(".hidden.pdf"), "hidden.pdf");
  const long = cleanFileName(`${"x".repeat(300)}.xlsx`);
  assert.equal(long.length, 100);
  assert.ok(long.endsWith(".xlsx"));
});

test("bytesMatchType: magic bytes per type; CSV has no NUL", () => {
  const b = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));
  assert.ok(bytesMatchType(b("%PDF-1.7\n"), "pdf"));
  assert.ok(!bytesMatchType(b("<html>"), "pdf"));
  assert.ok(bytesMatchType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), "png"));
  assert.ok(bytesMatchType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "jpeg"));
  assert.ok(bytesMatchType(b("PK\x03\x04rest"), "xlsx"));
  assert.ok(bytesMatchType(b("PK\x03\x04rest"), "zip"));
  assert.ok(bytesMatchType(b("a,b\n1,2\n"), "csv"));
  assert.ok(!bytesMatchType(b("a,b\x00"), "csv"));
  assert.ok(!bytesMatchType(new Uint8Array(), "csv"));
});

test("value-blind: the AI name keeps only code-chosen document words; the line has name and type only", () => {
  assert.equal(aiFileName("receipt.pdf"), "receipt.pdf");
  assert.equal(aiFileName("Challan_ABCDE1234F_2026-12-06.pdf"), "Challan_#_#-#-#.pdf");
  assert.equal(aiFileName("GSTIN 29ABCDE1234F1Z5 ack.pdf"), "# # ack.pdf");
  assert.equal(aiFileName("RAMESH KUMAR receipt.pdf"), "# # receipt.pdf");
  assert.equal(aiFileName(""), "file");
  // Review fix: names in any case are values; only code-chosen document words reach the AI.
  assert.equal(aiFileName("Ramesh_Kumar_receipt.pdf"), "#_#_receipt.pdf");
  assert.equal(aiFileName("ramesh kumar challan.pdf"), "# # challan.pdf");
  assert.equal(aiFileName("Sharma Traders Pvt Ltd Invoice.xlsx"), "# # # # Invoice.xlsx");
  assert.equal(aiFileName("रमेश रसीद.pdf"), "# #.pdf");
  assert.equal(aiFileName("receipt.kumar"), "receipt.#", "an unknown extension is masked too");
  for (const n of ["Ramesh_Kumar_receipt.pdf", "anita.desai@mail.in.pdf", "Mehta & Sons ack.zip"])
    assert.doesNotMatch(downloadAiLine(n, "pdf", "s04"), /Ramesh|Kumar|anita|desai|mail|Mehta|Sons/i);
  assert.equal(downloadAiLine("receipt.pdf", "pdf", "s04"), "receipt.pdf (PDF) saved as evidence for step 4.");
  assert.equal(downloadAiLine("ack 1234.zip", "zip", null), "ack #.zip (ZIP file) saved as evidence for this run.");
  assert.match(downloadSkipAiLine("file_type", "s10"), /at step 10 was not kept \(not a kept type\)/);
  assert.equal(stepWord("login_1"), "step login_1");
});

test("frames: toggle message, reply and upload headers are strict", () => {
  assert.equal(fromIndex, zAppDownloadsMessage, "exported from @orchesh/shared");
  assert.ok(zAppDownloadsMessage.safeParse({ t: "downloads", on: true }).success);
  assert.ok(zAppDownloadsMessage.safeParse({ t: "downloads_status" }).success);
  assert.ok(!zAppDownloadsMessage.safeParse({ t: "downloads", on: "yes" }).success);
  assert.ok(!zAppDownloadsMessage.safeParse({ t: "downloads", on: true, extra: 1 }).success);
  assert.ok(zDownloadsReply.safeParse({ ok: true, on: false }).success);
  assert.ok(zDownloadsReply.safeParse({ ok: false, error: "no_window" }).success);
  assert.ok(!zDownloadsReply.safeParse({ ok: true }).success);

  const good = { contentType: "application/pdf", type: "pdf", name: "receipt.pdf", stepId: "s04", length: "1200" };
  assert.ok(zDownloadHeaders.safeParse(good).success);
  assert.ok(zDownloadHeaders.safeParse({ ...good, stepId: null }).success);
  assert.ok(!zDownloadHeaders.safeParse({ ...good, contentType: "image/png" }).success, "mime must fit the type");
  assert.ok(!zDownloadHeaders.safeParse({ ...good, name: "receipt.zip" }).success, "name must fit the type");
  assert.ok(!zDownloadHeaders.safeParse({ ...good, name: "../receipt.pdf" }).success, "only clean names");
  assert.ok(!zDownloadHeaders.safeParse({ ...good, length: String(DOWNLOAD_MAX_BYTES + 1) }).success);
  assert.ok(!zDownloadHeaders.safeParse({ ...good, stepId: "s 4" }).success);
});

test("feature #8: the AI line names the file slot (names only); a bad slot falls back to evidence", () => {
  assert.equal(downloadAiLine("gstr2b.pdf", "pdf", "s04", "file.download_gstr_2b"), "#.pdf (PDF) saved as file.download_gstr_2b for step 4.");
  assert.equal(downloadAiLine("receipt.pdf", "pdf", "s04", null), "receipt.pdf (PDF) saved as evidence for step 4.");
  assert.equal(downloadAiLine("receipt.pdf", "pdf", "s04", "session.pan"), "receipt.pdf (PDF) saved as evidence for step 4.");
});
