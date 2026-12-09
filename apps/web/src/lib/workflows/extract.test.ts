/** D-integ-wf: the extract block reads a CSV / XLSX by code and saves a table file or one value (no database, no model). */
import "../../bench/harness/env";
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCsv, XLSX_MIME } from "../list/sheet";
import { extractExecutor, plainCsv, readTable } from "./extract";
import type { WorkflowCtx, WorkflowScope } from "./types";

test("plainCsv keeps every cell exactly (no formula guard) and parseCsv reads it back", () => {
  const head = ["Name", "Amount", "Note"];
  const rows = [["chinnu", "-500", "a, \"quoted\" one"], ["husn", "=1+1", " edge "]];
  assert.deepEqual(parseCsv(plainCsv(head, rows)), { headers: head, rows: rows.map((r) => r.map((c) => c.trim())) });
});

test("readTable: CSV and XLSX only; a reader error names numbers, never a cell", () => {
  assert.equal(readTable("file.a", { mime: "application/pdf", bytes: Buffer.from("%PDF") }).ok, false);
  const ok = readTable("file.a", { mime: "text/csv; charset=utf-8", bytes: Buffer.from("Who\nchinnu\n") });
  assert.deepEqual(ok, { ok: true, sheet: { headers: ["Who"], rows: [["chinnu"]] } });
  const bad = readTable("file.a", { mime: "text/csv", bytes: Buffer.from("Who\n") });
  assert.equal(bad.ok, false);
  assert.match((bad as { note: string }).note, /^file\.a: /);
  assert.equal(readTable("file.a", { mime: XLSX_MIME, bytes: Buffer.from("not a zip") }).ok, false);
});

const ctx: WorkflowCtx = { userId: "u", workflowId: "w", workflowRunId: "r", sessionId: "s", chatId: null, free: true };
function fakeScope(file: { fileName: string; mime: string; bytes: Uint8Array } | null) {
  const vals: Record<string, string> = {};
  const files: Record<string, { fileName: string; mime: string; text: string }> = {};
  const scope: WorkflowScope = {
    get: async (n) => vals[n] ?? null,
    put: async (n, _l, v) => { vals[n] = v; },
    file: async (n) => (n === "file.src" ? file : null),
    putFile: async (n, fileName, mime, bytes) => { files[n] = { fileName, mime, text: Buffer.from(bytes).toString("utf8") }; },
  };
  return { scope, vals, files };
}
const block = (as: string) => ({ kind: "extract", id: "bx", label: "Read", onFail: "stop", inputs: {}, from: "file.src", as }) as never;
const csv = (head: string[], rows: string[][]) => ({ fileName: "x.csv", mime: "text/csv", bytes: Buffer.from(plainCsv(head, rows)) });

test("as file.x: the whole table is saved as a CSV file under that name", async () => {
  const s = fakeScope(csv(["Contact", "Note"], [["chinnu", "hi"], ["husn", "-5"]]));
  const r = await extractExecutor.run(null as never, ctx, block("file.table"), s.scope);
  assert.deepEqual(r, { kind: "ended", outcome: "done", note: "Saved a table of 2 rows and 2 columns." });
  assert.equal(s.files["file.table"]!.fileName, "table.csv");
  assert.deepEqual(parseCsv(s.files["file.table"]!.text), { headers: ["Contact", "Note"], rows: [["chinnu", "hi"], ["husn", "-5"]] });
});

test("as session.x: exactly one cell is saved as the value; more is refused and nothing is saved", async () => {
  const one = fakeScope(csv(["Contact"], [["husn"]]));
  assert.equal((await extractExecutor.run(null as never, ctx, block("session.who"), one.scope)).kind, "ended");
  assert.equal(one.vals["session.who"], "husn");
  const many = fakeScope(csv(["Contact"], [["husn"], ["chinnu"]]));
  const r = await extractExecutor.run(null as never, ctx, block("session.who"), many.scope);
  assert.equal((r as { outcome: string }).outcome, "failed");
  assert.doesNotMatch(JSON.stringify(r), /husn|chinnu/, "the note holds no cell");
  assert.deepEqual(many.vals, {});
});

test("fail closed: a missing file, a PDF", async () => {
  assert.deepEqual(await extractExecutor.run(null as never, ctx, block("file.t"), fakeScope(null).scope), { kind: "ended", outcome: "failed", note: "The file file.src is missing." });
  const pdf = await extractExecutor.run(null as never, ctx, block("file.t"), fakeScope({ fileName: "a.pdf", mime: "application/pdf", bytes: Buffer.from("%PDF") }).scope);
  assert.match((pdf as { note: string }).note, /not a table/);
});
