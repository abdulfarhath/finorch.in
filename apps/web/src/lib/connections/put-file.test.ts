/**
 * D-160: `ToolCtx.putFile`. A connector tool saves a file into the chat's work session through the same checks as the
 * user's upload (10 MB, allowed type by its bytes). Fake file store (no DB, no blob store, no network). The brain and
 * the card get the file NAME (`file.x`) and the file name only; never the content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import type { ConnectorTool } from "@orchesh/shared";
import { DOCX_MIME, FILE_MAX_BYTES, XLSX_MIME } from "../session-upload";
import { useConnector, type AvailableTool, type ConnectorDeps } from "./run-tool";
import type { ConnStore } from "./tokens";

const CSV = "party,amount\nAcme Traders Pvt,11800\nZenith Mills,5900\n";
const zip = (part: string) => Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from(`....[Content_Types].xml....${part}....`, "latin1")]);

type Saved = { name: string; fileName: string; mime: string; bytes: Buffer };

function setup(files: { name: string; fileName: string; mime: string; bytes: Uint8Array }[], o: { noFiles?: boolean; summary?: string } = {}) {
  const store = new Map<string, Saved>();
  const tool: ConnectorTool<Record<string, never>> = {
    name: "fake.get_files",
    description: "Save the files of the fake app.",
    kind: "read",
    input: z.strictObject({}),
    async run(ctx) {
      for (const f of files) await ctx.putFile(f.name, f.fileName, f.mime, f.bytes);
      return { stored: [], summary: o.summary ?? `Saved ${files.length} files.` };
    },
  };
  const found: AvailableTool = { tool, provider: "fake", app: "Fake", apiHosts: [] };
  const conn = { touch: async () => undefined, setStatus: async () => undefined } as unknown as ConnStore;
  const deps: ConnectorDeps = {
    store: conn, userId: "u1", sessionId: "s1", chatId: "c1",
    available: async () => [found],
    putValue: async (name) => name,
    valueOf: async () => null, // (an object literal without it gets Object.prototype.valueOf: TS refuses that)
    createCall: async () => "call-1",
  };
  if (!o.noFiles) deps.putFile = async (name, fileName, mime, bytes) => { store.set(name, { name, fileName, mime, bytes }); };
  return { deps, store, run: () => useConnector(deps, { tool: "fake.get_files", input: {} }) };
}

test("D-160: putFile stores pdf, csv, xlsx, docx, png and txt with the type sniffed from the bytes", async () => {
  const pdf = Buffer.from("%PDF-1.7 report");
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
  const s = setup([
    { name: "file.drive_report", fileName: "report.pdf", mime: "application/pdf", bytes: pdf },
    { name: "ledgers", fileName: "ledgers.csv", mime: "text/csv", bytes: Buffer.from(CSV) },
    { name: "file.sheet", fileName: "sheet", mime: "application/octet-stream", bytes: zip("xl/workbook.xml") },
    { name: "file.letter", fileName: "letter.docx", mime: XLSX_MIME, bytes: zip("word/document.xml") },
    { name: "file.photo", fileName: "photo.png", mime: "image/png", bytes: png },
    { name: "file.notes", fileName: "notes.txt", mime: "text/plain", bytes: new TextEncoder().encode("hello there") },
  ]);
  const r = await s.run();
  assert.ok(r.ok);
  assert.deepEqual([...s.store.values()].map((f) => [f.name, f.mime]), [
    ["file.drive_report", "application/pdf"], ["file.ledgers", "text/csv"], ["file.sheet", XLSX_MIME],
    ["file.letter", DOCX_MIME], ["file.photo", "image/png"], ["file.notes", "text/plain"],
  ], "`x` becomes `file.x`; the type comes from the bytes, not from what the app said");
  assert.ok(s.store.get("file.drive_report")!.bytes.equals(pdf), "the bytes are kept as they came");
  assert.deepEqual(r.stored.map((x) => x.name), ["file.drive_report", "file.ledgers", "file.sheet", "file.letter", "file.photo", "file.notes"]);
  assert.equal(r.stored[0]!.label, "report.pdf", "the label is the file name");
});

test("D-160: the brain and the card never get the file content", async () => {
  const s = setup([{ name: "file.ledgers", fileName: "ledgers.csv", mime: "text/csv", bytes: Buffer.from(CSV) }], { summary: "Saved Acme Traders Pvt in a file." });
  const r = await s.run();
  assert.ok(r.ok);
  const out = JSON.stringify(r);
  for (const bit of ["Acme Traders", "Zenith", "11800", "5900"]) assert.ok(!out.includes(bit), `no "${bit}" in the outcome`);
  assert.match(out, /file\.ledgers/);
  assert.equal(r.summary, "Saved 1 value.", "a summary that holds file text is replaced by a count");
});

test("D-160: putFile refuses an empty file, a file over 10 MB, html, svg, an exe and a bad name; nothing is stored", async () => {
  const bad: [string, string, Uint8Array][] = [
    ["file.a", "a.pdf", new Uint8Array(0)],
    ["file.b", "b.pdf", Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(FILE_MAX_BYTES)])],
    ["file.c", "c.html", Buffer.from("<html><script>x</script></html>")],
    ["file.d", "d.svg", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")],
    ["file.e", "e.exe", Buffer.from([0x4d, 0x5a, 0x90, 0x00])],
    ["file.f", "f.zip", Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("plain zip")])],
    ["file.Bad-Name", "g.pdf", Buffer.from("%PDF-1.7")],
    ["session.h", "h.pdf", Buffer.from("%PDF-1.7")],
  ];
  for (const [name, fileName, bytes] of bad) {
    const s = setup([{ name, fileName, mime: "application/pdf", bytes }]);
    const r = await s.run();
    assert.equal(r.ok, false, `${name} ${fileName} is refused`);
    assert.equal(s.store.size, 0);
  }
});

test("D-160: a label that looks like personal data is shown as the file name `file.x`; no file store = refused", async () => {
  const s = setup([{ name: "file.notice", fileName: "notice ABCPE1234F.pdf", mime: "application/pdf", bytes: Buffer.from("%PDF-1.7") }]);
  const r = await s.run();
  assert.ok(r.ok);
  assert.deepEqual(r.stored, [{ name: "file.notice", label: "file.notice" }]);
  assert.equal(s.store.get("file.notice")!.fileName, "notice ABCPE1234F.pdf", "the user still sees the real file name");

  const none = setup([{ name: "file.x", fileName: "x.pdf", mime: "application/pdf", bytes: Buffer.from("%PDF-1.7") }], { noFiles: true });
  assert.equal((await none.run()).ok, false);
});
