/**
 * CORE2-5 phase 2 (RN-5, A1): a replay step that could not be done is `needs_repair` (its gate row says which step),
 * not "waiting for you"; continue on it goes on (needs_repair -> running). Other waits stay waiting_human.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { getTableColumns } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pg-proxy";
import * as schema from "./schema.ts";
import { closeGate, openGate } from "./runs.ts";
import type { Tx } from "./client.ts";

const RUN = "0190a000-0000-7000-8000-000000000071";
const USER = "0190a000-0000-7000-8000-000000000072";
const runCols = Object.values(getTableColumns(schema.runs)).map((c) => c.name);
const gateCols = Object.values(getTableColumns(schema.gateEvents)).map((c) => c.name);

function fakeDb(status: string) {
  const run: Record<string, unknown> = { id: RUN, user_id: USER, status, mode: "replay", loop_state: {}, session_id: USER };
  let gate: Record<string, unknown> | null = null;
  const db = drizzle(async (sql, params) => {
    const q = sql.toLowerCase();
    if (/^(begin|commit|rollback)/.test(q)) return { rows: [] };
    if (q.startsWith(`select`) && q.includes(`from "runs"`)) return { rows: [runCols.map((n) => run[n] ?? null)] };
    if (q.startsWith(`select`) && q.includes(`from "gate_events"`)) return { rows: gate && !gate.closed_at ? [gateCols.map((n) => gate![n] ?? null)] : [] };
    if (q.startsWith(`insert into "gate_events"`)) {
      gate = { id: "g1", user_id: USER, run_id: RUN, kind: params.find((p) => typeof p === "string" && /^[A-Z_]+$/.test(p)), opened_at: new Date().toISOString(), closed_at: null };
      return { rows: [gateCols.map((n) => gate![n] ?? null)] };
    }
    if (q.startsWith(`update "gate_events"`)) { if (gate) gate.closed_at = new Date().toISOString(); return { rows: [] }; }
    if (q.startsWith(`update "runs"`)) {
      run.status = params.find((p) => typeof p === "string" && Object.keys(schema).length && ["running", "waiting_human", "needs_repair", "paused", "failed"].includes(p));
      return { rows: [runCols.map((n) => run[n] ?? null)] };
    }
    if (q.includes(`insert into "audit_log"`)) return { rows: [] };
    throw new Error(`unexpected query: ${sql}`);
  }, { schema });
  return { tx: db as unknown as Tx, run, gate: () => gate };
}

test("phase 2: a replay step hand-over held as needs_repair keeps its gate row, the run is needs_repair (not waiting)", async () => {
  const f = fakeDb("running");
  const g = await openGate(f.tx, RUN, { kind: "BLOCKED", stepId: "s3", hold: "needs_repair" });
  assert.equal(g.kind, "BLOCKED");
  assert.equal(f.run.status, "needs_repair");
});

test("phase 2: a plain gate still waits for the user (waiting_human)", async () => {
  const f = fakeDb("running");
  await openGate(f.tx, RUN, { kind: "LOGIN" });
  assert.equal(f.run.status, "waiting_human");
});

test("phase 2: continue on a needs_repair step closes its gate and the run goes on", async () => {
  const f = fakeDb("running");
  await openGate(f.tx, RUN, { kind: "BLOCKED", stepId: "s3", hold: "needs_repair" });
  const r = await closeGate(f.tx, RUN);
  assert.equal(r.status, "running");
  assert.ok(f.gate()?.closed_at, "the gate row is closed");
});
