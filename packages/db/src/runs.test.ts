/**
 * loop 4.1: a new start ends an open run of the same chat that the extension never picked up (CORE2-5: the run slot is
 * the chat's, 0020; it was the work session's before).
 * No database: a pg-proxy drizzle client answers each query from a tiny in-memory table of runs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { getTableColumns } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pg-proxy";
import { zRunStatus } from "@orchesh/shared";
import * as schema from "./schema.ts";
import { createRun, RunError } from "./runs.ts";
import type { Tx } from "./client.ts";

const SESSION = "0190a000-0000-7000-8000-000000000001";
const USER = "0190a000-0000-7000-8000-000000000002";
const OLD = "0190a000-0000-7000-8000-000000000003";
const NEW = "0190a000-0000-7000-8000-000000000004";
const CHAT = "0190a000-0000-7000-8000-000000000005";

const runCols = Object.values(getTableColumns(schema.runs)).map((c) => c.name);
type Row = Record<string, unknown>;
const asArray = (r: Row) => runCols.map((n) => r[n] ?? null);

/** A fake database with one session and the runs given. `steps`: run ids that have a run_steps row. */
function fakeDb(rows: Row[], steps: string[] = []) {
  const runsById = new Map(rows.map((r) => [r.id as string, { ...r }]));
  const audits: unknown[][] = [];
  const db = drizzle(async (sql, params) => {
    const q = sql.toLowerCase();
    if (/^(begin|commit|rollback)/.test(q)) return { rows: [] };
    if (q.includes(`from "chats"`)) return { rows: [[CHAT]] };
    if (q.includes(`insert into "audit_log"`)) { audits.push(params); return { rows: [] }; }
    if (q.includes(`from "run_steps"`)) return { rows: steps.includes(params[0] as string) ? [["s"]] : [] };
    if (q.includes(`update "gate_events"`)) return { rows: [] };
    if (q.includes(`insert into "runs"`)) {
      const r = { id: NEW, user_id: USER, session_id: SESSION, chat_id: CHAT, status: "queued", mode: "training", loop_state: {} };
      runsById.set(NEW, r);
      return { rows: [asArray(r)] };
    }
    if (q.includes(`update "runs"`)) {
      const id = params[params.length - 1] as string;
      const r = runsById.get(id)!;
      r.status = params.find((p) => zRunStatus.safeParse(p).success);
      return { rows: [asArray(r)] };
    }
    if (q.includes(`from "runs"`)) {
      const open = [...runsById.values()].filter((r) => !["done", "failed", "stopped"].includes(r.status as string));
      if (q.startsWith(`select "id", "status", "started_at" from "runs"`)) return { rows: open.slice(0, 1).map((r) => [r.id, r.status, r.started_at ?? null]) };
      if (q.includes("for update")) return { rows: [asArray(runsById.get(params[0] as string)!)] };
      throw new Error(`unexpected runs query: ${sql}`);
    }
    throw new Error(`unexpected query: ${sql}`);
  }, { schema });
  return { db, runsById, audits };
}

const start = (db: ReturnType<typeof fakeDb>["db"]) =>
  createRun(db as unknown as Tx, { userId: USER, sessionId: SESSION, chatId: CHAT, mode: "training", goal: "x" }); // pg-proxy has no transactions

test("a start with an open, never-started run of the same session succeeds and the old run is ended", async () => {
  const f = fakeDb([{ id: OLD, user_id: USER, session_id: SESSION, chat_id: CHAT, status: "queued", mode: "replay", loop_state: {} }]);
  const run = await start(f.db);
  assert.equal(run.id, NEW);
  assert.equal(f.runsById.get(OLD)!.status, "failed");
  assert.equal(f.audits.length, 1);
  assert.ok(f.audits[0]!.some((p) => typeof p === "string" && p.includes(OLD)));
});

test("an open run that has started still refuses a new start", async () => {
  const f = fakeDb([{ id: OLD, user_id: USER, session_id: SESSION, chat_id: CHAT, status: "running", mode: "replay", started_at: new Date().toISOString(), loop_state: {} }]);
  await assert.rejects(start(f.db), (e) => e instanceof RunError && e.code === "conflict");
  assert.equal(f.runsById.get(OLD)!.status, "running");
});

test("a queued run that already logged a step still refuses a new start", async () => {
  const f = fakeDb([{ id: OLD, user_id: USER, session_id: SESSION, chat_id: CHAT, status: "queued", mode: "replay", loop_state: {} }], [OLD]);
  await assert.rejects(start(f.db), (e) => e instanceof RunError && e.code === "conflict");
  assert.equal(f.runsById.get(OLD)!.status, "queued");
});
