// D-research1: the live report's research columns (per case: did research run, sources, steps; totals with vs without).
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderReport, reportJson, researchRow, researchTotals, type CaseResult, type StepRow } from "./report.ts";

const step = (i: number): StepRow => ({ at: i, stepId: `s${i}`, ok: true, method: "ai", failure: null, ms: 10, aiTurns: 1 });
const mk = (id: string, verdict: CaseResult["verdict"], steps: number, research: CaseResult["research"], repeat?: number): CaseResult => ({
  id, level: 1, order: "o", outcome: "x", verdict, reason: "r", ms: 1000, runIds: ["r1"], runStatus: "done",
  steps: Array.from({ length: steps }, (_, i) => step(i)), calls: [], cards: [], pressed: [], urls: [], research, ...(repeat ? { repeat } : {}),
});

test("research row: from the stored note, value-free counts only", () => {
  assert.equal(researchRow(null), null);
  assert.equal(researchRow({}), null);
  assert.deepEqual(researchRow({ status: "ok", steps: ["a", "b"], sources: ["https://x.example/help"], searches: 2 }), { ran: true, status: "ok", lines: 2, sources: 1 });
  assert.deepEqual(researchRow({ status: "skipped", reason: "off" }), { ran: false, status: "skipped", reason: "off", lines: 0, sources: 0 });
  assert.deepEqual(researchRow({ status: "failed", reason: "timeout" }), { ran: true, status: "failed", reason: "timeout", lines: 0, sources: 0 });
});

test("research totals: pass rate and mean steps with vs without notes, first runs only; in the report and report.json", () => {
  const ok = researchRow({ status: "ok", steps: ["a"], sources: ["https://x.example/a", "https://x.example/b"] });
  const off = researchRow({ status: "skipped", reason: "off" });
  const cases = [mk("a", "pass", 4, ok), mk("b", "fail", 6, ok), mk("c", "pass", 9, off), mk("d", "pass", 3, null), mk("a-r2", "pass", 1, ok, 2)];
  assert.deepEqual(researchTotals(cases), [
    { group: "with", n: 2, pass: 1, rate: "50 %", meanSteps: "5.0" },
    { group: "without", n: 2, pass: 2, rate: "100 %", meanSteps: "6.0" },
  ]);
  const input = { date: "2026-12-16", appUrl: "-", extId: "e", keyPresent: true, freeMode: true, preflight: [], plumbing: [], cases, ownerTodo: [],
    appConfig: { models: {}, tier: "accurate", qualityFirst: true, leanShots: true, freeDefault: true, research: true, env: {} } };
  const md = renderReport(input);
  assert.match(md, /Web research before a learning run \(FINORCH_RESEARCH\) \| ON/);
  assert.match(md, /\| with research \| 2 \| 1 \| 50 % \| 5\.0 \|/);
  assert.match(md, /\| without research \| 2 \| 2 \| 100 % \| 6\.0 \|/);
  assert.match(md, /Web research: ok, 1 plan line\(s\), 2 source\(s\)\./);
  assert.match(md, /Web research: skipped \(off\), 0 plan line\(s\), 0 source\(s\)\./);
  assert.match(md, /Runs: r1; last status done; 4 step\(s\)/);
  assert.equal(JSON.parse(reportJson(input)).summary.research[0].meanSteps, "5.0");
});
