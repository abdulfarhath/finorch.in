import assert from "node:assert/strict";
import { test } from "node:test";
import { crc32, deflateRawSync } from "node:zlib";
import { CELL_MAX, SHEET_MAX_COLS, SHEET_MAX_ROWS, SheetError, XLSX_MIME, csvCell, parseCsv, parseSheet, parseXlsx, toCsv } from "./sheet";

// ---- a tiny zip writer for the tests ----
type Part = { name: string; data: string | Buffer; stored?: boolean; usize?: number; flags?: number };
function zip(parts: Part[], opts: { zip64?: boolean } = {}): Buffer {
  const chunks: Buffer[] = [];
  const cd: Buffer[] = [];
  let off = 0;
  for (const p of parts) {
    const raw = Buffer.from(p.data);
    const comp = p.stored ? raw : deflateRawSync(raw);
    const name = Buffer.from(p.name);
    const method = p.stored ? 0 : 8;
    const usize = p.usize ?? raw.length;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(p.flags ?? 0, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc32(raw), 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(usize, 22); lh.writeUInt16LE(name.length, 26);
    chunks.push(lh, name, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(p.flags ?? 0, 8); ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc32(raw), 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(usize, 24); ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(off, 42);
    cd.push(ch, name);
    off += 30 + name.length + comp.length;
  }
  const cdBuf = Buffer.concat(cd);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(opts.zip64 ? 0xffff : parts.length, 8); end.writeUInt16LE(opts.zip64 ? 0xffff : parts.length, 10);
  end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...chunks, cdBuf, end]);
}

const WB = '<workbook xmlns:r="x"><sheets><sheet name="S" sheetId="1" r:id="rId1"/><sheet name="T" sheetId="2" r:id="rId2"/></sheets></workbook>';
const RELS = '<Relationships><Relationship Id="rId2" Target="worksheets/sheet2.xml"/><Relationship Id="rId1" Type="t" Target="worksheets/sheet1.xml"/></Relationships>';
function book(sheet: string, shared?: string, extra: Part[] = []): Buffer {
  return zip([
    { name: "xl/workbook.xml", data: WB }, { name: "xl/_rels/workbook.xml.rels", data: RELS },
    ...(shared ? [{ name: "xl/sharedStrings.xml", data: shared }] : []),
    { name: "xl/worksheets/sheet1.xml", data: `<worksheet><sheetData>${sheet}</sheetData></worksheet>` },
    { name: "xl/worksheets/sheet2.xml", data: "<worksheet><sheetData><row r=\"1\"><c r=\"A1\" t=\"inlineStr\"><is><t>WRONG</t></is></c></row></sheetData></worksheet>" },
    ...extra,
  ]);
}

test("xlsx: shared, inline, number, boolean, rich text, entities, first sheet only", () => {
  const shared = '<sst><si><t>Name</t></si><si><t>Age</t></si><si><r><t>Ra</t></r><r><t xml:space="preserve">m &amp; Co</t></r></si><si><t>Ok</t></si></sst>';
  const s = parseXlsx(book(
    '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>Flag</t></is></c></row>' +
    '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>27</v></c><c r="C2" t="b"><v>1</v></c></row>' +
    '<row r="3"><c r="A3" t="str"><v>a &lt;b&gt; &quot;q&quot; &#65;&#x42;</v></c><c r="B3"><v>1.5</v></c><c r="C3" t="b"><v>0</v></c></row>',
    shared,
  ));
  assert.deepEqual(s.headers, ["Name", "Age", "Flag"]);
  assert.deepEqual(s.rows, [["Ram & Co", "27", "TRUE"], ['a <b> "q" AB', "1.5", "FALSE"]]);
});

test("xlsx: a gap column keeps its place; AA is the 27th column; no r falls back to order", () => {
  const s = parseXlsx(book(
    '<row r="1"><c r="A1" t="inlineStr"><is><t>a</t></is></c><c r="C1" t="inlineStr"><is><t>c</t></is></c><c r="AA1" t="inlineStr"><is><t>z</t></is></c></row>' +
    '<row><c t="inlineStr"><is><t>1</t></is></c><c t="inlineStr"><is><t>2</t></is></c></row>',
  ));
  assert.equal(s.headers.length, 27);
  assert.deepEqual([s.headers[0], s.headers[1], s.headers[2], s.headers[26]], ["a", "", "c", "z"]);
  assert.deepEqual(s.rows[0]!.slice(0, 3), ["1", "2", ""]);
});

test("xlsx: a stored (method 0) entry and a leading / in the target work", () => {
  const b = zip([
    { name: "xl/workbook.xml", data: WB, stored: true },
    { name: "xl/_rels/workbook.xml.rels", data: '<Relationships><Relationship Id="rId1" Target="/xl/worksheets/s.xml"/></Relationships>', stored: true },
    { name: "xl/worksheets/s.xml", data: '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>h</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>v</t></is></c></row></sheetData></worksheet>', stored: true },
  ]);
  assert.deepEqual(parseXlsx(b), { headers: ["h"], rows: [["v"]] });
  assert.deepEqual(parseSheet(b, XLSX_MIME), { headers: ["h"], rows: [["v"]] });
});

test("xlsx refused: not a zip, no workbook, bomb, lying size, ZIP64, encrypted, too many entries", () => {
  assert.throws(() => parseXlsx(Buffer.from("hello world, not a zip at all")), SheetError);
  assert.throws(() => parseXlsx(zip([{ name: "a.txt", data: "x" }])), SheetError);
  assert.throws(() => parseXlsx(zip([{ name: "xl/workbook.xml", data: "x", usize: 31 * 1024 * 1024 }])), /too large/);
  const big = Buffer.alloc(2 * 1024 * 1024, 0x61);
  assert.throws(() => parseXlsx(zip([{ name: "xl/workbook.xml", data: big, usize: 10 }])), SheetError, "produces more than it declares");
  assert.throws(() => parseXlsx(zip([{ name: "xl/workbook.xml", data: "x" }], { zip64: true })), /ZIP64/);
  assert.throws(() => parseXlsx(zip([{ name: "xl/workbook.xml", data: "x", flags: 1 }])), /protected/);
  assert.throws(() => parseXlsx(zip(Array.from({ length: 2001 }, (_, i) => ({ name: `p${i}`, data: "x", stored: true })))), /too many parts/);
});

test("csv: quotes, embedded newline, BOM, CRLF, blank rows, padding, trim", () => {
  const s = parseCsv('﻿name,note,x\r\n"Ram, Co","say ""hi""\nbye", a \r\n\r\n,,\r\nSita\r\n');
  assert.deepEqual(s.headers, ["name", "note", "x"]);
  assert.deepEqual(s.rows, [["Ram, Co", 'say "hi"\nbye', "a"], ["Sita", "", ""]]);
  assert.deepEqual(parseCsv("a,b\rc,d").rows, [["c", "d"]]);
});

test("csv: semicolon and tab; a comma wins; a quoted comma is not a separator", () => {
  assert.deepEqual(parseCsv("a;b\n1;2").rows, [["1", "2"]]);
  assert.deepEqual(parseCsv("a\tb\n1\t2").headers, ["a", "b"]);
  assert.deepEqual(parseCsv('"a,b";c\n1;2').headers, ["a,b", "c"]);
  assert.deepEqual(parseCsv("a,b;c\n1,2;3").headers, ["a", "b;c"]);
});

test("csv: extra data cell grows the headers; empty trailing columns fall away", () => {
  assert.deepEqual(parseCsv("a,b,,\n1,2,,").headers, ["a", "b"]);
  const s = parseCsv("a\n1,9");
  assert.deepEqual(s.headers, ["a", ""]);
  assert.deepEqual(s.rows, [["1", "9"]]);
});

test("sheet errors: empty, no rows, too many rows or columns, long cell (no cell text in the message)", () => {
  assert.throws(() => parseCsv(""), /The sheet is empty\./);
  assert.throws(() => parseCsv("\r\n,,\r\n"), /The sheet is empty\./);
  assert.throws(() => parseCsv("a,b"), /The sheet has no rows under the headers\./);
  assert.throws(() => parseCsv("a\n" + Array.from({ length: SHEET_MAX_ROWS + 1 }, () => "1").join("\n")), /more than 1000 rows/);
  assert.equal(parseCsv("a\n" + Array.from({ length: SHEET_MAX_ROWS }, () => "1").join("\n")).rows.length, SHEET_MAX_ROWS);
  assert.throws(() => parseCsv(Array.from({ length: SHEET_MAX_COLS + 1 }, (_, i) => `h${i}`).join(",") + "\n1"), /more than 50 columns/);
  const secret = "SECRETVALUE" + "x".repeat(CELL_MAX);
  try {
    parseCsv(`a,b\n1,${secret}`);
    assert.fail("should throw");
  } catch (e) {
    assert.ok(e instanceof SheetError);
    assert.match(e.message, /row 2, column 2/);
    assert.ok(!e.message.includes("SECRET"));
  }
  assert.throws(() => parseSheet(Buffer.from("x"), "application/pdf"), SheetError);
  assert.deepEqual(parseSheet(Buffer.from("a,b\n1,2"), "text/csv; charset=utf-8").rows, [["1", "2"]]);
});

test("csvCell: formula guard and quoting", () => {
  assert.equal(csvCell("=SUM(A1)"), "'=SUM(A1)");
  assert.equal(csvCell("+1"), "'+1");
  assert.equal(csvCell("-2"), "'-2");
  assert.equal(csvCell("@x"), "'@x");
  assert.equal(csvCell("\tx"), "'\tx");
  assert.equal(csvCell("a,b"), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell("a\nb"), '"a\nb"');
  assert.equal(csvCell(" a"), '" a"');
  assert.equal(csvCell("plain"), "plain");
});

test("toCsv: BOM, CRLF, fixed width, round trip through parseCsv", () => {
  const out = toCsv(["name", "status"], [["Ram, Co", 'say "hi"\nok'], ["=1+1"], ["a", "b", "extra"]]);
  assert.ok(out.startsWith("﻿"));
  assert.ok(out.endsWith("\r\n"));
  const back = parseCsv(out);
  assert.deepEqual(back.headers, ["name", "status"]);
  assert.deepEqual(back.rows, [["Ram, Co", 'say "hi"\nok'], ["'=1+1", ""], ["a", "b"]]);
});

test("xlsx (review M2): many unclosed tags parse in linear time; an empty or self-closed <v> is no value, never shared string 0", () => {
  const evil = '<row r="1"><c r="A1" t="inlineStr"><is><t>H</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>x</t></is></c></row>' + '<row r="9">'.repeat(200_000) + "<c><v>1";
  const t0 = Date.now();
  const s = parseXlsx(book(evil));
  assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
  assert.deepEqual(s.rows, [["x"]]);
  const shared = "<sst><si><t>SECRET0</t></si><si><t>Head</t></si></sst>";
  const e = parseXlsx(book('<row r="1"><c r="A1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v/></c><c r="B2" t="inlineStr"><is><t>y</t></is></c></row><row r="3"><c r="A3" t="s"><v></v></c><c r="B3" t="inlineStr"><is><t>z</t></is></c></row>', shared));
  assert.deepEqual(e.rows.map((r) => r[0]), ["", ""]);
});

test("xlsx (review 2 MED-1): a workbook or rels full of unclosed tags is refused or parsed in linear time", () => {
  const row = '<row r="1"><c r="A1" t="inlineStr"><is><t>H</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>x</t></is></c></row>';
  const sheet = { name: "xl/worksheets/sheet1.xml", data: `<worksheet><sheetData>${row}</sheetData></worksheet>` };
  for (const [wb, rels] of [
    ["<workbook>" + "<sheet".repeat(80_000), RELS],
    [WB, "<Relationships>" + "<Relationship".repeat(40_000)],
    ["<workbook>" + "<sheet".repeat(400_000), RELS],
  ] as const) {
    const t0 = Date.now();
    assert.throws(() => parseXlsx(zip([{ name: "xl/workbook.xml", data: wb }, { name: "xl/_rels/workbook.xml.rels", data: rels }, sheet])), SheetError);
    assert.ok(Date.now() - t0 < 1500, `took ${Date.now() - t0} ms`);
  }
});
