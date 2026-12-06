/**
 * CORE2-5 (SPEC-5 §5.4, R-5 / R-6, amendments A1-A4): one active run per CHAT (not per work session), the new status
 * `needs_repair`, the chat's own agent + skill, and the tab pin (runs.tab_id, written once). No database: the migration
 * text and pg-proxy fakes, like the 0013 / 0014 tests.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { getTableColumns } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pg-proxy";
import { ENUMS } from "@orchesh/shared";
import * as schema from "./schema.ts";
import { createRun, holdStatus, RUN_TRANSITIONS, RunError } from "./runs.ts";
import { activeRunForChat, chatAgentSkill, claimEvent, setChatAgentSkill, setRunTab } from "./chat-runs.ts";
import { chatOfRun } from "./task-state.ts";
import type { Tx } from "./client.ts";

const mig = (f: string) => readFileSync(resolve(import.meta.dirname, "../migrations", f), "utf8");
const USER = "0190a000-0000-7000-8000-000000000051";
const SESSION = "0190a000-0000-7000-8000-000000000052";
const CHAT_A = "0190a000-0000-7000-8000-000000000053";
const CHAT_B = "0190a000-0000-7000-8000-000000000054";
const OLD = "0190a000-0000-7000-8000-000000000055";
const NEW = "0190a000-0000-7000-8000-000000000056";
const AGENT = "0190a000-0000-7000-8000-000000000057";
const SUB = "0190a000-0000-7000-8000-000000000058";

type Journal = { entries: { idx: number; tag: string; when: number }[] };

// ── migrations ───────────────────────────────────────────────────────────────────────────────────────────────────

test("0019: needs_repair is added alone (a new enum value cannot be used in the transaction that adds it)", () => {
  const sql = mig("0019_needs_repair.sql");
  assert.match(sql, /ALTER TYPE "public"\."run_status" ADD VALUE IF NOT EXISTS 'needs_repair';/);
  const statements = sql.split("\n").filter((l) => l.trim() && !l.trim().startsWith("--"));
  assert.equal(statements.length, 1, "one statement only");
  assert.ok((ENUMS.runStatus as readonly string[]).includes("needs_repair"), "enums.ts has the value (pg enum + zod come from it)");
});

test("journal: 0019 and 0020 follow 0018 at idx 19 / 20; every later migration has a larger `when` (drizzle skips a smaller one)", () => {
  const j = JSON.parse(mig("meta/_journal.json")) as Journal;
  const at = (tag: string) => j.entries.find((e) => e.tag === tag);
  const m18 = at("0018_connector_call_checks"), m19 = at("0019_needs_repair"), m20 = at("0020_runs_per_chat");
  assert.ok(m18 && m19 && m20);
  assert.equal(m19.idx, 19);
  assert.equal(m20.idx, 20);
  // drizzle applies an entry only when its `when` is larger than the last applied one: `when` must grow with idx.
  for (let i = 1; i < j.entries.length; i++) assert.ok(j.entries[i]!.when > j.entries[i - 1]!.when, j.entries[i]!.tag);
  for (const e of j.entries) assert.ok(mig(`${e.tag}.sql`).length > 0, e.tag);
});

/** The (from, to) pairs in the trigger function of a migration. */
function triggerPairs(sql: string): Set<string> {
  const body = sql.slice(sql.indexOf("NOT IN ("), sql.indexOf(") THEN"));
  return new Set([...body.matchAll(/\('([a-z_]+)', '([a-z_]+)'\)/g)].map((m) => `${m[1]}>${m[2]}`));
}

test("0020: the SQL status trigger holds exactly RUN_TRANSITIONS (change both together), with the needs_repair moves", () => {
  const sql = mig("0020_runs_per_chat.sql");
  assert.match(sql, /CREATE OR REPLACE FUNCTION orchesh_run_status_check\(\)/);
  const want = new Set(Object.entries(RUN_TRANSITIONS).flatMap(([from, tos]) => tos.map((to) => `${from}>${to}`)));
  assert.deepEqual([...triggerPairs(sql)].sort(), [...want].sort());
  assert.ok(want.has("running>needs_repair"));
  for (const to of ["running", "waiting_human", "paused", "failed", "stopped"]) assert.ok(want.has(`needs_repair>${to}`), to);
  assert.equal(RUN_TRANSITIONS.needs_repair.includes("done"), false, "a run that needs repair is never done without a step");
});

test("0020: runs.chat_id (FK set null, backfilled), runs.tab_id, the per-chat slot index replaces the per-session one", () => {
  const sql = mig("0020_runs_per_chat.sql");
  assert.match(sql, /ALTER TABLE "runs" ADD COLUMN IF NOT EXISTS "chat_id" uuid;/);
  assert.match(sql, /FOREIGN KEY \("chat_id"\) REFERENCES "chats"\("id"\) ON DELETE SET NULL/);
  assert.match(sql, /UPDATE "runs" r SET "chat_id" = t\."chat_id" FROM "chat_task_state" t WHERE t\."run_id" = r\."id"/);
  assert.match(sql, /WHERE t\."parked_run_id" = r\."id"/);
  assert.match(sql, /ALTER TABLE "runs" ADD COLUMN IF NOT EXISTS "tab_id" integer;/);
  assert.match(sql, /DROP INDEX IF EXISTS "runs_one_active_per_session";/);
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS "runs_one_active_per_chat" ON "runs" USING btree \("chat_id"\)\s+WHERE "runs"\."chat_id" IS NOT NULL AND "runs"\."status" NOT IN \('done', 'failed', 'stopped', 'paused'\)/);
  // The backfill and the index must not use the new enum value (same transaction as 0019).
  const outsideFn = sql.slice(sql.indexOf("$fn$;") + 5);
  assert.doesNotMatch(outsideFn, /needs_repair/);
  assert.doesNotMatch(sql, /DISABLE ROW LEVEL SECURITY|DROP POLICY|NO FORCE/, "RLS stays: owner_only covers new columns");
});

test("0020: runs.tab_origin keeps the pinned tab's site (Chrome reuses tab ids after a restart)", () => {
  const sql = mig("0020_runs_per_chat.sql");
  assert.match(sql, /ALTER TABLE "runs" ADD COLUMN IF NOT EXISTS "tab_origin" text;/);
  assert.equal(getTableColumns(schema.runs).tabOrigin.notNull, false);
});

test("0020: controller_events (idempotency keys of the controller): PK (user_id, event_id), chat cascade, created_at index, RLS", () => {
  const sql = mig("0020_runs_per_chat.sql");
  assert.match(sql, /CREATE TABLE IF NOT EXISTS "controller_events" \(/);
  assert.match(sql, /"user_id" uuid DEFAULT app_user_id\(\) NOT NULL REFERENCES "users"\("id"\)/);
  assert.match(sql, /"chat_id" uuid NOT NULL REFERENCES "chats"\("id"\) ON DELETE CASCADE/);
  assert.match(sql, /PRIMARY KEY \("user_id", "event_id"\)/);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS "controller_events_created_at_idx" ON "controller_events" USING btree \("created_at"\)/);
  assert.ok(sql.trimEnd().endsWith("SELECT orchesh_secure_tables();"), "RLS owner_only on user_id for the new table");
  const cfg = getTableConfig(schema.controllerEvents);
  assert.deepEqual(cfg.primaryKeys[0]?.columns.map((c) => c.name), ["user_id", "event_id"]);
  assert.equal(cfg.foreignKeys.find((f) => f.reference().columns[0]?.name === "chat_id")?.onDelete, "cascade");
  assert.ok(cfg.indexes.some((i) => i.config.name === "controller_events_created_at_idx"));
});

test("claimEvent: INSERT … ON CONFLICT DO NOTHING; true only for a new event id", async () => {
  const claimed = new Set<string>();
  const f = fakeDb([], [], (q, p) => {
    if (q.includes(`from "chats"`)) return p.includes(CHAT_B) ? [] : [[CHAT_A]]; // RLS: chat B is not the caller's
    if (!q.startsWith(`insert into "controller_events"`)) return undefined;
    const id = p.find((x) => typeof x === "string" && x.startsWith("ev-")) as string;
    if (claimed.has(id)) return [];
    claimed.add(id);
    return [[id]];
  });
  assert.equal(await claimEvent(f.tx, CHAT_A, "ev-1"), true);
  assert.equal(await claimEvent(f.tx, CHAT_A, "ev-1"), false, "the same event runs once");
  assert.equal(await claimEvent(f.tx, CHAT_A, "ev-2"), true);
  const q = f.seen.find((x) => x.sql.startsWith(`insert into "controller_events"`))!;
  assert.match(q.sql, /on conflict do nothing/);
  assert.deepEqual(q.params, ["ev-1", CHAT_A], "user_id is never sent: the column default (app_user_id(), RLS) fills it");
  assert.match(q.sql, /values \(\$1, (default|app_user_id\(\)), \$2, default\)/);
  await assert.rejects(claimEvent(f.tx, CHAT_A, ""), /event id/);
  // A foreign key check does not go through RLS (real Postgres, review 9): the chat is checked under RLS first.
  await assert.rejects(claimEvent(f.tx, CHAT_B, "ev-3"), (e) => e instanceof RunError && e.code === "not_found");
  assert.equal(f.seen.some((x) => x.sql.startsWith(`insert into "controller_events"`) && x.params.includes("ev-3")), false);
});

test("0020: chats.agent_id and chats.subagent_id (FK set null), backfilled from the chat's run skill", () => {
  const sql = mig("0020_runs_per_chat.sql");
  assert.match(sql, /ALTER TABLE "chats" ADD COLUMN IF NOT EXISTS "agent_id" uuid;/);
  assert.match(sql, /ALTER TABLE "chats" ADD COLUMN IF NOT EXISTS "subagent_id" uuid;/);
  assert.match(sql, /FOREIGN KEY \("agent_id"\) REFERENCES "agents"\("id"\) ON DELETE SET NULL/);
  assert.match(sql, /FOREIGN KEY \("subagent_id"\) REFERENCES "subagents"\("id"\) ON DELETE SET NULL/);
  assert.match(sql, /UPDATE "chats" c SET "subagent_id" = s\."subagent_id", "agent_id" = sa\."agent_id"/);
});

test("schema mirrors 0020: columns, FKs, the per-chat slot index; no per-session slot index any more", () => {
  const r = getTableColumns(schema.runs);
  assert.equal(r.chatId.notNull, false);
  assert.equal(r.tabId.notNull, false);
  const rc = getTableConfig(schema.runs);
  assert.equal(rc.foreignKeys.find((f) => f.reference().columns[0]?.name === "chat_id")?.onDelete, "set null");
  const slot = rc.indexes.find((i) => i.config.name === "runs_one_active_per_chat");
  assert.ok(slot?.config.unique);
  assert.equal(rc.indexes.some((i) => i.config.name === "runs_one_active_per_session"), false);
  const c = getTableColumns(schema.chats);
  assert.equal(c.agentId.notNull, false);
  assert.equal(c.subagentId.notNull, false);
  const cc = getTableConfig(schema.chats);
  for (const col of ["agent_id", "subagent_id"]) assert.equal(cc.foreignKeys.find((f) => f.reference().columns[0]?.name === col)?.onDelete, "set null", col);
});

// ── createRun: the slot is the chat's ────────────────────────────────────────────────────────────────────────────

const runCols = Object.values(getTableColumns(schema.runs)).map((c) => c.name);
type Row = Record<string, unknown>;
const asArray = (r: Row) => runCols.map((n) => r[n] ?? null);
const ACTIVE = (s: unknown) => !["done", "failed", "stopped", "paused"].includes(s as string);

/** A fake database with the given runs. Records every query. `steps`: run ids that have a run_steps row. */
function fakeDb(rows: Row[], steps: string[] = [], extra: (q: string, params: unknown[]) => unknown[][] | undefined = () => undefined) {
  const runsById = new Map(rows.map((r) => [r.id as string, { ...r }]));
  const seen: { sql: string; params: unknown[] }[] = [];
  const db = drizzle(async (sql, params) => {
    const q = sql.toLowerCase();
    seen.push({ sql: q, params });
    const x = extra(q, params);
    if (x) return { rows: x };
    if (/^(begin|commit|rollback)/.test(q)) return { rows: [] };
    if (q.includes(`from "chats"`)) return { rows: [[params[0]]] };
    if (q.includes(`from "users"`)) return { rows: [[USER]] };
    if (q.includes(`from "work_sessions"`)) return { rows: [[SESSION]] };
    if (q.includes(`insert into "audit_log"`)) return { rows: [] };
    if (q.includes(`from "run_steps"`)) return { rows: steps.includes(params[0] as string) ? [["s"]] : [] };
    if (q.includes(`update "gate_events"`)) return { rows: [] };
    if (q.startsWith(`insert into "runs"`)) {
      const r: Row = { id: NEW, user_id: USER, session_id: SESSION, status: "queued", mode: "training", loop_state: {} };
      r.chat_id = params.find((p) => p === CHAT_A || p === CHAT_B) ?? null;
      runsById.set(NEW, r);
      return { rows: [asArray(r)] };
    }
    if (q.startsWith(`update "runs"`)) {
      const id = params[params.length - 1] as string;
      const r = runsById.get(id)!;
      r.status = params.find((p) => typeof p === "string" && ["failed", "running", "stopped"].includes(p));
      return { rows: [asArray(r)] };
    }
    if (q.includes(`from "runs"`)) {
      if (q.includes("for update")) return { rows: [asArray(runsById.get(params[0] as string)!)] };
      const chat = q.includes(`"chat_id" is null`) ? null : params.find((p) => p === CHAT_A || p === CHAT_B);
      const open = [...runsById.values()].filter((r) => r.chat_id === chat && ACTIVE(r.status));
      return { rows: open.slice(0, 1).map((r) => [r.id, r.status, r.started_at ?? null]) };
    }
    throw new Error(`unexpected query: ${sql}`);
  }, { schema });
  return { tx: db as unknown as Tx, runsById, seen };
}

const startIn = (tx: Tx, chatId: string | null) =>
  createRun(tx, { userId: USER, sessionId: SESSION, chatId, mode: "training", goal: "message chinnu saying hi" });

test("RN-4: an open (waiting) run in chat A never blocks a new run in chat B, in the same work session", async () => {
  const f = fakeDb([{ id: OLD, user_id: USER, session_id: SESSION, chat_id: CHAT_A, status: "waiting_human", started_at: new Date().toISOString(), mode: "replay", loop_state: {} }]);
  const run = await startIn(f.tx, CHAT_B);
  assert.equal(run.id, NEW);
  assert.equal(run.chatId, CHAT_B, "runs.chat_id is written");
  assert.equal(f.runsById.get(OLD)!.status, "waiting_human", "chat A's run is untouched");
  assert.ok(f.seen.some((s) => s.sql.includes(`from "chats"`) && s.sql.includes("for update")), "the chat row is locked, not the session");
  assert.equal(f.seen.some((s) => s.sql.includes(`from "work_sessions"`) && s.sql.includes("for update")), false);
});

test("the slot check looks at the same chat only (runs.chat_id), never the whole session", async () => {
  const f = fakeDb([]);
  await startIn(f.tx, CHAT_A);
  const check = f.seen.find((s) => s.sql.startsWith(`select "id", "status", "started_at" from "runs"`));
  assert.ok(check);
  assert.match(check.sql, /"runs"\."chat_id" = \$1/);
  assert.doesNotMatch(check.sql, /"session_id"/);
  assert.match(check.sql, /not in \(\$\d+, \$\d+, \$\d+, \$\d+\)/, "terminal statuses + paused do not hold the slot");
  assert.ok(check.params.includes("paused"));
});

test("a started open run of the SAME chat still refuses a new start; a never-started one is ended", async () => {
  const busy = fakeDb([{ id: OLD, user_id: USER, session_id: SESSION, chat_id: CHAT_A, status: "running", started_at: new Date().toISOString(), mode: "replay", loop_state: {} }]);
  await assert.rejects(startIn(busy.tx, CHAT_A), (e) => e instanceof RunError && e.code === "conflict" && !/another run/i.test(e.message));
  assert.equal(busy.runsById.get(OLD)!.status, "running");
  const stale = fakeDb([{ id: OLD, user_id: USER, session_id: SESSION, chat_id: CHAT_A, status: "queued", mode: "replay", loop_state: {} }]);
  assert.equal((await startIn(stale.tx, CHAT_A)).id, NEW);
  assert.equal(stale.runsById.get(OLD)!.status, "failed");
});

test("a paused run of the same chat (user pause or parked side task) does not hold the slot", async () => {
  const f = fakeDb([{ id: OLD, user_id: USER, session_id: SESSION, chat_id: CHAT_A, status: "paused", started_at: new Date().toISOString(), mode: "training", loop_state: {} }]);
  assert.equal((await startIn(f.tx, CHAT_A)).id, NEW);
  assert.equal(f.runsById.get(OLD)!.status, "paused");
});

test("a run with no chat (POST /api/runs) is never refused for a chat's open run", async () => {
  const f = fakeDb([{ id: OLD, user_id: USER, session_id: SESSION, chat_id: CHAT_A, status: "running", started_at: new Date().toISOString(), mode: "replay", loop_state: {} }]);
  assert.equal((await startIn(f.tx, null)).id, NEW);
});

test("D-rev20: one active NO-CHAT run per user (RLS: the caller's runs); a never-started one is ended", async () => {
  const busy = fakeDb([{ id: OLD, user_id: USER, session_id: SESSION, chat_id: null, status: "running", started_at: new Date().toISOString(), mode: "replay", loop_state: {} }]);
  await assert.rejects(startIn(busy.tx, null), (e) => e instanceof RunError && e.code === "conflict");
  const check = busy.seen.find((s) => s.sql.startsWith(`select "id", "status", "started_at" from "runs"`))!;
  assert.match(check.sql, /"runs"\."chat_id" is null/);
  assert.ok(busy.seen.some((s) => s.sql.includes(`from "users"`) && s.sql.includes("for update")), "the user row is locked");
  const stale = fakeDb([{ id: OLD, user_id: USER, session_id: SESSION, chat_id: null, status: "queued", mode: "replay", loop_state: {} }]);
  assert.equal((await startIn(stale.tx, null)).id, NEW);
  assert.equal(stale.runsById.get(OLD)!.status, "failed");
});

test("a chat id that is not the caller's (RLS: no row) is not found", async () => {
  const f = fakeDb([], [], (q) => (q.includes(`from "chats"`) ? [] : undefined));
  await assert.rejects(startIn(f.tx, CHAT_A), (e) => e instanceof RunError && e.code === "not_found");
});

// ── helpers ───────────────────────────────────────────────────────────────────────────────────────────────────────

test("activeRunForChat: the run that holds the chat's slot, else null", async () => {
  const f = fakeDb([
    { id: OLD, user_id: USER, session_id: SESSION, chat_id: CHAT_A, status: "needs_repair", mode: "replay", loop_state: {} },
  ], [], (q, p) => (q.includes(`from "runs"`) && !q.includes("for update")
    ? (p.includes(CHAT_A) ? [[OLD, "needs_repair", "replay", null]] : [])
    : undefined));
  assert.deepEqual(await activeRunForChat(f.tx, CHAT_A), { id: OLD, status: "needs_repair", mode: "replay", startedAt: null });
  assert.equal(await activeRunForChat(f.tx, CHAT_B), null);
  const q = f.seen.find((s) => s.sql.includes(`from "runs"`))!;
  assert.match(q.sql, /"runs"\."chat_id" = \$1/);
  assert.ok(q.params.includes("paused") && q.params.includes("done"));
});

test("chatAgentSkill / setChatAgentSkill: the chat owns its agent and skill; a skill brings its own agent", async () => {
  const f = fakeDb([], [], (q, p) => {
    if (q.startsWith(`select "agent_id", "subagent_id" from "chats"`)) return p.includes(CHAT_A) ? [[AGENT, SUB]] : [];
    if (q.startsWith(`select "agent_id" from "subagents"`)) return [[AGENT]];
    if (q.startsWith(`select "id" from "agents"`)) return p.includes(AGENT) ? [[AGENT]] : [];
    if (q.startsWith(`update "chats"`)) return [];
    return undefined;
  });
  assert.deepEqual(await chatAgentSkill(f.tx, CHAT_A), { agentId: AGENT, subagentId: SUB });
  assert.equal(await chatAgentSkill(f.tx, CHAT_B), null);
  await setChatAgentSkill(f.tx, CHAT_B, { subagentId: SUB });
  const up = f.seen.filter((s) => s.sql.startsWith(`update "chats"`)).at(-1)!;
  assert.ok(up.sql.includes(`"agent_id" = $`) && up.sql.includes(`"subagent_id" = $`));
  assert.ok(up.params.includes(AGENT) && up.params.includes(SUB) && up.params.includes(CHAT_B));
  await setChatAgentSkill(f.tx, CHAT_B, { agentId: AGENT });
  const up2 = f.seen.filter((s) => s.sql.startsWith(`update "chats"`)).at(-1)!;
  assert.ok(up2.sql.includes(`"agent_id" = $`));
  assert.equal(up2.sql.includes(`"subagent_id"`) && !up2.sql.includes(`where "chats"."id"`), false);
  assert.doesNotMatch(up2.sql.split("where")[0]!, /"subagent_id"/, "setting the agent alone keeps the chat's skill");
  const n = f.seen.length;
  await setChatAgentSkill(f.tx, CHAT_B, { agentId: "0190a000-0000-7000-8000-0000000000ff" }); // not the caller's (RLS: no row)
  assert.equal(f.seen.slice(n).some((s) => s.sql.startsWith(`update "chats"`)), false, "another user's agent is never linked");
});

test("setRunTab (A4): written once, from the first snapshot; the chat keeps it for its next run", async () => {
  let tab: number | null = null;
  const f = fakeDb([], [], (q, p) => {
    if (q.startsWith(`update "runs"`) && q.includes(`"tab_id" is null`)) {
      if (tab !== null) return [];
      tab = p.find((x) => typeof x === "number") as number;
      return [[tab, "web.whatsapp.com", CHAT_A]];
    }
    if (q.startsWith(`select "tab_id", "tab_origin" from "runs"`)) return [[tab, "web.whatsapp.com"]];
    if (q.startsWith(`update "chat_task_state"`)) return [];
    return undefined;
  });
  assert.deepEqual(await setRunTab(f.tx, OLD, 41, "web.whatsapp.com"), { tabId: 41, origin: "web.whatsapp.com", pinnedNow: true });
  assert.ok(f.seen.some((s) => s.sql.startsWith(`update "runs"`) && s.sql.includes(`"tab_origin" = $`) && s.params.includes("web.whatsapp.com")));
  assert.ok(f.seen.some((s) => s.sql.startsWith(`update "chat_task_state"`) && s.sql.includes(`"tab_id" = $`) && s.params.includes(41) && s.params.includes(CHAT_A)));
  const n = f.seen.length;
  assert.deepEqual(await setRunTab(f.tx, OLD, 99, "www.youtube.com"), { tabId: 41, origin: "web.whatsapp.com", pinnedNow: false }, "a second tab never moves the pin");
  assert.equal(f.seen.slice(n).some((s) => s.sql.startsWith(`update "chat_task_state"`)), false);
});

test("chatOfRun reads runs.chat_id first (cards go to the run's own chat), then the chat task links", async () => {
  const f = fakeDb([], [], (q) => (q.startsWith(`select "chat_id" from "runs"`) ? [[CHAT_B]] : undefined));
  assert.equal(await chatOfRun(f.tx, OLD), CHAT_B);
  assert.equal(f.seen.some((s) => s.sql.includes(`from "chat_task_state"`)), false);
});

test("A1: a changed page sends a running run to needs_repair; other holds (and a changed page while waiting) pause", () => {
  assert.equal(holdStatus("running", true), "needs_repair");
  assert.equal(holdStatus("running", false), "paused", "token cap, site rule, user pause: not a repair");
  assert.equal(holdStatus("waiting_human", true), "paused", "waiting_human cannot move to needs_repair");
  assert.equal(holdStatus("ready_to_submit", true), "paused");
});

test("D-rev21: POST /api/runs with another user's chatId: RLS hides that chat, so createRun says not_found (no run)", async () => {
  // RLS (chats_owner) returns no row for a chat of another user: the fake answers the chat lock with no rows.
  const f = fakeDb([], [], (q) => (q.includes(`from "chats"`) ? [] : undefined));
  await assert.rejects(startIn(f.tx, CHAT_B), (e: unknown) => e instanceof RunError && e.code === "not_found");
  assert.equal(f.seen.some((s) => s.sql.startsWith(`insert into "runs"`)), false, "no run is written");
});
