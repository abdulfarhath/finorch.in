/** Lane rules #11: the trail export renderers. HTML escapes every field; the PDF is well formed and ASCII-safe. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { TrailRow } from "@orchesh/db";
import { escapeHtml, pdfText, renderTrailHtml, renderTrailPdf, trailCells, trailPdfLines } from "./trail-export";

const head = { runId: "0190a000-0000-7000-8000-000000000001", status: "done", madeAt: "2026-12-08T10:00:00.000Z" };
const row = (seq: number, o: Partial<TrailRow> = {}): TrailRow => ({
  seq, at: "2026-12-08T09:00:00.123Z", action: "CLICK", target: "Send", valueName: null, outcome: "ok", ms: 40, repairNote: null, ...o,
});

test("HTML: every field is escaped, nothing becomes markup", () => {
  const evil = row(1, { target: `<img src=x onerror="alert(1)">&'`, repairNote: "<script>x</script>" });
  const html = renderTrailHtml(head, [evil]);
  assert.ok(!html.includes("<img"), "no raw tag");
  assert.ok(!html.includes("<script>"), "no raw script");
  assert.ok(html.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&amp;&#39;"));
  assert.match(html, /^<!doctype html>/);
  assert.equal(escapeHtml(`a&b<c>"d'`), "a&amp;b&lt;c&gt;&quot;d&#39;");
});

test("HTML: one row per trail row, in order, with the value name", () => {
  const html = renderTrailHtml(head, [row(1, { valueName: "session.contact", action: "TYPE" }), row(2)]);
  const trs = html.match(/<tr><td>/g) ?? [];
  assert.equal(trs.length, 2);
  assert.ok(html.indexOf("session.contact") < html.indexOf("<td>2</td>"));
});

test("PDF: header, objects, xref offsets and trailer are consistent", () => {
  const bytes = renderTrailPdf(head, [row(1), row(2, { target: "Name (first) \\ last" })]);
  const pdf = new TextDecoder("latin1").decode(bytes);
  assert.ok(pdf.startsWith("%PDF-1.4\n"));
  assert.ok(pdf.trimEnd().endsWith("%%EOF"));
  const start = Number(/startxref\n(\d+)/.exec(pdf)![1]);
  assert.ok(pdf.slice(start).startsWith("xref\n"), "startxref points at xref");
  const offs = [...pdf.slice(start).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  offs.forEach((o, i) => assert.ok(pdf.slice(o).startsWith(`${i + 1} 0 obj`), `object ${i + 1} at its offset`));
  assert.ok(pdf.includes("Name \\(first\\) \\\\ last"), "( ) and \\ are escaped");
});

test("PDF: non-ASCII becomes ?, long trails split into pages, every byte is ASCII", () => {
  const rows = Array.from({ length: 120 }, (_, i) => row(i + 1, { target: "café ₹" }));
  const bytes = renderTrailPdf(head, rows);
  assert.ok(bytes.every((b) => b < 128), "ASCII only");
  const pdf = new TextDecoder().decode(bytes);
  assert.match(pdf, /\/Count (\d+)/);
  assert.ok(Number(/\/Count (\d+)/.exec(pdf)![1]) >= 3, "several pages");
  assert.equal(pdfText("café"), "caf?");
  assert.equal(trailPdfLines(head, rows).filter((l) => /^\d+ \| /.test(l)).length, 120);
});

test("an empty trail still renders both files", () => {
  assert.ok(renderTrailHtml(head, []).includes("<tbody>"));
  assert.ok(renderTrailPdf(head, []).length > 100);
  assert.equal(trailCells(row(3, { ms: null }))[6], "");
});

test("HTML keeps non-ASCII text (escaped, UTF-8); the PDF replaces it with ?", () => {
  const r = row(1, { target: "Amount ₹ owner’s <b>", repairNote: "कोई" });
  const html = renderTrailHtml(head, [r]);
  assert.ok(html.includes('<meta charset="utf-8">'));
  assert.ok(html.includes("Amount ₹ owner’s &lt;b&gt;") && html.includes("कोई"));
  const pdf = new TextDecoder().decode(renderTrailPdf(head, [r]));
  assert.ok(pdf.includes("Amount ? owner?s <b>") || pdf.includes("Amount ? owner?s <b>".replace(/[()\\]/g, "\\$&")));
});

test("the action shows as a plain word in the cells (page, HTML and PDF share them); an unknown code is lowercased", () => {
  assert.equal(trailCells(row(1, { action: "RULE_END" }))[2], "Stop rule");
  assert.equal(trailCells(row(1, { action: "OPEN" }))[2], "Open page");
  assert.equal(trailCells(row(1, { action: "NEW_THING" }))[2], "new thing");
  assert.ok(!renderTrailHtml(head, [row(1, { action: "CLICK" })]).includes(">CLICK<"));
});
