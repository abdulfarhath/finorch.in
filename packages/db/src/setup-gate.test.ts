/**
 * D-rev23 (review of D-core2-5g): a Settings fix closes ONLY the run's open SETUP gate of that exact cause, under the
 * run's row lock. Another gate (a SUBMIT / LOGIN gate opened in between, a hold, another cause) is never closed
 * without the user (R4); a gate closed already (a second save at the same time) closes nothing.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { getTableColumns } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pg-proxy";
import * as schema from "./schema.ts";
import { closeSetupGate } from "./runs.ts";
import type { Tx } from "./client.ts";

const RUN = "0190a000-0000-7000-8000-000000000081";
const USER = "0190a000-0000-7000-8000-000000000082";
const runCols = Object.values(getTableColumns(schema.runs)).map((c) => c.name);

function fakeDb(status: string, gate: { kind: string; step_id: string | null; closed: boolean }) {
  const run: Record<string, unknown> = { id: RUN, user_id: USER, status, mode: "replay", loop_state: {}, session_id: USER };
  const seen: string[] = [];
  const db = drizzle(async (sql, params) => {
    const q = sql.toLowerCase();
    seen.push(q);
    if (/^(begin|commit|rollback)/.test(q)) return { rows: [] };
    if (q.startsWith(`select`) && q.includes(`from "runs"`)) return { rows: [runCols.map((n) => run[n] ?? null)] };
    if (q.startsWith(`update "gate_events"`)) {
      // The WHERE must name the kind and the cause: a gate matches only when both are among the bound values.
      const hit = !gate.closed && q.includes(`"closed_at" is null`) && params.includes(gate.kind) && gate.kind === "SETUP"
        && gate.step_id !== null && params.includes(gate.step_id);
      if (!hit) return { rows: [] };
      gate.closed = true;
      return { rows: [[new Date(Date.now() - 5000).toISOString()]] };
    }
    if (q.startsWith(`update "runs"`)) {
      const to = params.find((p) => typeof p === "string" && ["running", "waiting_human"].includes(p));
      if (to) run.status = to;
      return { rows: [runCols.map((n) => run[n] ?? null)] };
    }
    if (q.includes(`insert into "audit_log"`)) return { rows: [] };
    throw new Error(`unexpected query: ${sql}`);
  }, { schema });
  return { tx: db as unknown as Tx, run, gate, seen };
}

test("D-rev23: the matching SETUP cause closes under the run lock and the run goes on", async () => {
  const f = fakeDb("waiting_human", { kind: "SETUP", step_id: "~setup:limit", closed: false });
  const r = await closeSetupGate(f.tx, RUN, "~setup:limit");
  assert.equal(r?.status, "running");
  assert.equal(f.gate.closed, true);
  assert.ok(f.seen.findIndex((q) => q.includes(`from "runs"`) && q.includes("for update")) < f.seen.findIndex((q) => q.startsWith(`update "gate_events"`)), "the run row is locked first");
});

test("D-rev23: a non-setup gate (SUBMIT / LOGIN opened in between) is never closed by a Settings fix", async () => {
  for (const g of [{ kind: "SUBMIT", step_id: "s4" }, { kind: "LOGIN", step_id: null }, { kind: "SETUP", step_id: "~hold:tab" }, { kind: "SETUP", step_id: "~setup:key" }]) {
    const f = fakeDb("waiting_human", { ...g, closed: false });
    assert.equal(await closeSetupGate(f.tx, RUN, "~setup:limit"), null, JSON.stringify(g));
    assert.equal(f.gate.closed, false, JSON.stringify(g));
    assert.equal(f.run.status, "waiting_human");
  }
});

test("D-rev23: a gate closed already (a second save at once) or a run that moved on closes nothing", async () => {
  const done = fakeDb("waiting_human", { kind: "SETUP", step_id: "~setup:limit", closed: true });
  assert.equal(await closeSetupGate(done.tx, RUN, "~setup:limit"), null);
  const moved = fakeDb("running", { kind: "SETUP", step_id: "~setup:limit", closed: false });
  assert.equal(await closeSetupGate(moved.tx, RUN, "~setup:limit"), null);
  assert.equal(moved.gate.closed, false);
});
