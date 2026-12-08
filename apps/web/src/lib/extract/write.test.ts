import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { crc32 as zcrc32, inflateRawSync } from "node:zlib";
import type { MapColumn } from "@orchesh/shared";
import { validateRows } from "./validate.ts";
import { EXTRACT_MIME, crc32, fileName, toCsv, toXlsx } from "./write.ts";

const col = (field: string, type: MapColumn["type"]): MapColumn => ({ header: field, field, type });
const COLS = [col("inv", "id"), col("date", "date"), col("amount", "money"), col("party", "text")];
const V = validateRows(COLS, [
  ["INV-1", "05/04/2026", "1,00,000.50", "Acme, \"Ltd\""],
  ["INV-2", "bad", "12", "=SUM(A1)"],
  ["INV-3", "31/12/2026", "-5", "नमस्ते\nline2"],
]);

/** A tiny ZIP reader: central directory, inflate, check the CRC the archive states. */
function unzip(buf: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd >= 0, "end of central directory");
  const n = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < n; i++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nl = buf.readUInt16LE(p + 28);
    const lho = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nl).toString("utf8");
    assert.equal(buf.readUInt32LE(lho), 0x04034b50);
    const ds = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28);
    const raw = buf.subarray(ds, ds + csize);
    const data = method === 8 ? inflateRawSync(raw) : raw;
    assert.equal(data.length, usize);
    assert.equal(zcrc32(data), crc, `crc of ${name}`);
    out.set(name, data.toString("utf8"));
    p += 46 + nl;
  }
  return out;
}

test("CRC32 matches node:zlib", () => {
  for (const s of ["", "a", "hello world", "x".repeat(10_000)]) assert.equal(crc32(Buffer.from(s)), zcrc32(Buffer.from(s)));
});

test("fileName: [a-z0-9-] only, from the name and the date", () => {
  const d = new Date("2026-12-08T10:00:00Z");
  assert.equal(fileName("Invoice Table — GST/Portal!", "xlsx", d), "invoice-table-gst-portal-20261208.xlsx");
  assert.equal(fileName("../../etc/passwd", "csv", d), "etc-passwd-20261208.csv");
  assert.equal(fileName("नमस्ते", "csv", d), "extract-20261208.csv");
  assert.match(fileName("a".repeat(300), "csv", d), /^[a-z0-9-]+\.csv$/);
});

test("mime types", () => {
  assert.equal(EXTRACT_MIME.csv, "text/csv; charset=utf-8");
  assert.match(EXTRACT_MIME.xlsx, /spreadsheetml\.sheet$/);
});

test("CSV: BOM, CRLF, header, quoting, formula guard, numbers raw, unicode kept", () => {
  const b = toCsv(V);
  assert.deepEqual([...b.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const s = b.toString("utf8").slice(1);
  assert.ok(s.startsWith("inv,date,amount,party\r\n"));
  assert.ok(s.endsWith("\r\n"));
  assert.ok(s.includes('INV-1,2026-04-05,100000.5,"Acme, ""Ltd"""\r\n'));
  assert.ok(s.includes("INV-2,bad,12,'=SUM(A1)\r\n"), "formula start is quoted as text");
  assert.ok(s.includes('INV-3,2026-12-31,-5,"नमस्ते\nline2"'), "true negative number is not guarded");
  const g = toCsv({ ...V, rows: [["+1", "-x", "\tt", "@a"]] });
  assert.equal(g.toString("utf8").split("\r\n")[1], "'+1,'-x,'\tt,'@a");
});

test("XLSX: valid zip, parts, inline strings, numbers, date serials, escaping", () => {
  const files = unzip(toXlsx(V, "My: Sheet/1"));
  assert.deepEqual([...files.keys()].sort(), [
    "[Content_Types].xml", "_rels/.rels", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml",
  ]);
  assert.match(files.get("xl/workbook.xml")!, /<sheet name="My {2}Sheet 1"/);
  const sh = files.get("xl/worksheets/sheet1.xml")!;
  assert.match(sh, /<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">inv<\/t><\/is><\/c>/);
  assert.match(sh, /<c r="B2" s="2"><v>46117<\/v><\/c>/); // 2026-04-05
  assert.match(sh, /<c r="C2"><v>100000.5<\/v><\/c>/);
  assert.match(sh, /<c r="B3" t="inlineStr"><is><t xml:space="preserve">bad<\/t>/); // bad date stays raw text
  assert.match(sh, /<t xml:space="preserve">=SUM\(A1\)<\/t>/); // a string cell is never a formula
  assert.ok(!sh.includes("<f>"));
  assert.match(sh, /नमस्ते\nline2/);
  assert.match(files.get("xl/styles.xml")!, /formatCode="yyyy\\-mm\\-dd"/);
  for (const [n, x] of files) assert.ok(x.startsWith("<?xml"), n);
});

test("XLSX: XML escaping and illegal control chars", () => {
  const v = validateRows([col("t", "text")], [["a<b>&\"c'\u0001\u0008d\ud800"], ["ok"]]);
  const sh = unzip(toXlsx(v)).get("xl/worksheets/sheet1.xml")!;
  assert.match(sh, /a&lt;b&gt;&amp;&quot;c'd�?/);
  assert.ok(![...sh].some((ch) => ch.charCodeAt(0) < 9));
});

test("XLSX: more than 26 columns get AA.. references; an empty table still opens", () => {
  const cols = Array.from({ length: 28 }, (_, i) => col(`c${i}`, "text"));
  const sh = unzip(toXlsx(validateRows(cols, [cols.map((_, i) => `v${i}`)]))).get("xl/worksheets/sheet1.xml")!;
  assert.match(sh, /<c r="AB1"/);
  assert.match(sh, /<dimension ref="A1:AB2"\/>/);
  const e = unzip(toXlsx(validateRows(COLS, []))).get("xl/worksheets/sheet1.xml")!;
  assert.match(e, /<dimension ref="A1:D1"\/>/);
});

const hasOpenpyxl = spawnSync("python3", ["-I", "-c", "import openpyxl"]).status === 0;
test("XLSX opens in openpyxl (skipped when it is not installed)", { skip: !hasOpenpyxl }, () => {
  const dir = mkdtempSync(join(tmpdir(), "xlsx-"));
  const f = join(dir, "t.xlsx");
  writeFileSync(f, toXlsx(V));
  const py = "import sys,openpyxl;ws=openpyxl.load_workbook(sys.argv[1]).active;print(repr([[c.value for c in r] for r in ws.iter_rows()]))";
  const r = spawnSync("python3", ["-I", "-c", py, f], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /'inv', 'date', 'amount', 'party'/);
  assert.match(r.stdout, /datetime\.datetime\(2026, 4, 5, 0, 0\)/);
  assert.match(r.stdout, /100000\.5/);
  assert.match(r.stdout, /'=SUM\(A1\)'/);
});
