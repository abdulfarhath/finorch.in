/**
 * D-cloudrun1 (0044 browser_per_run): runs."where", the viewer token and the start ticket in the database, the device of a
 * run, the meter. No database in the gate (as message-feedback.test.ts): the RLS proof reads the migration, and a pg-proxy
 * fake keeps the rows so the single-use rules (one UPDATE with the right WHERE) are checked by behaviour.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/pg-proxy";
import * as schema from "./schema.ts";
import type { Tx } from "./client.ts";
import { claimStartTicket, claimViewerToken, createBrowserTask, createViewerToken, meterBrowserTask, revokeRunDevices, sha256 } from "./browser-runs.ts";

const mig = (f: string) => readFileSync(resolve(import.meta.dirname, "../migrations", f), "utf8");
const A = "0190a000-0000-7000-8000-0000000000a1";
const B = "0190a000-0000-7000-8000-0000000000b1";
const RUN = "0190a000-0000-7000-8000-0000000000e1";

test("0044: runs.where is local or server (default local); browser tables are owned and secured (owner_only)", () => {
  const sql = mig("0045_browser_per_run.sql");
  assert.match(sql, /ALTER TABLE "runs" ADD COLUMN "where" text DEFAULT 'local' NOT NULL/);
  assert.match(sql, /CHECK \("where" IN \('local', 'server'\)\)/);
  assert.match(sql, /"browser_ms" bigint DEFAULT 0 NOT NULL/);
  assert.match(sql, /"stream_bytes" bigint DEFAULT 0 NOT NULL/);
  for (const t of ["browser_tasks", "browser_viewer_tokens"]) {
    assert.match(sql, new RegExp(`CREATE TABLE "${t}" \\([\\s\\S]*?"user_id" uuid NOT NULL REFERENCES "users"\\("id"\\)`), `${t} is owned`);
    assert.match(sql, new RegExp(`CREATE TABLE "${t}" \\([\\s\\S]*?"run_id" uuid NOT NULL REFERENCES "runs"\\("id"\\) ON DELETE CASCADE`), `${t} goes with its run`);
  }
  assert.match(sql, /CREATE UNIQUE INDEX "browser_tasks_one_open_per_run" ON "browser_tasks" \("run_id"\) WHERE "status" <> 'ended'/);
  assert.match(sql, /"extension_sessions" ADD COLUMN "run_id" uuid REFERENCES "runs"\("id"\) ON DELETE CASCADE/);
  assert.match(sql, /"extension_pair_codes" ADD COLUMN "run_id" uuid REFERENCES "runs"\("id"\) ON DELETE CASCADE/);
  assert.doesNotMatch(sql, /"token" text|"ticket" text/, "only hashes are stored");
  assert.match(sql.trim(), /SELECT orchesh_secure_tables\(\);$/);
  const journal = JSON.parse(mig("meta/_journal.json")) as { entries: { idx: number; tag: string }[] };
  assert.ok(journal.entries.some((e) => e.tag === "0045_browser_per_run"));
});

test("0048 (D-cloudrun10): redial tokens are owned, secured, go with their task, and only their hash is stored", () => {
  const sql = mig("0048_browser_redial.sql");
  assert.match(sql, /CREATE TABLE "browser_redial_tokens" \([\s\S]*?"user_id" uuid NOT NULL REFERENCES "users"\("id"\)/);
  assert.match(sql, /"task_id" uuid NOT NULL REFERENCES "browser_tasks"\("id"\) ON DELETE CASCADE/);
  assert.match(sql, /"token_hash" text NOT NULL/);
  assert.doesNotMatch(sql, /"token" text/, "only hashes are stored");
  assert.match(sql.trim(), /SELECT orchesh_secure_tables\(\);$/);
  const journal = JSON.parse(mig("meta/_journal.json")) as { entries: { idx: number; tag: string }[] };
  assert.ok(journal.entries.some((e) => e.tag === "0048_browser_redial"));
});

test("0049 (D-cloudrun11): a task's owner process and its heartbeat; open tasks indexed by heartbeat", () => {
  const sql = mig("0049_browser_task_owner.sql");
  assert.match(sql, /ALTER TABLE "browser_tasks" ADD COLUMN "owner" text;/);
  assert.match(sql, /ALTER TABLE "browser_tasks" ADD COLUMN "owner_seen_at" timestamp with time zone;/);
  assert.match(sql, /CHECK \("owner" IS NULL OR char_length\("owner"\) BETWEEN 1 AND 64\)/);
  assert.match(sql, /CREATE INDEX "browser_tasks_owner_idx" ON "browser_tasks" \("owner_seen_at"\) WHERE "status" <> 'ended'/);
  assert.match(sql.trim(), /SELECT orchesh_secure_tables\(\);$/);
  const journal = JSON.parse(mig("meta/_journal.json")) as { entries: { idx: number; tag: string }[] };
  assert.ok(journal.entries.some((e) => e.tag === "0049_browser_task_owner"));
});

test("0050 (D-startcard6): an extension device's last socket state (open, closed, dropped) and when", () => {
  const sql = mig("0050_extension_socket_state.sql");
  assert.match(sql, /ALTER TABLE "extension_sessions" ADD COLUMN "socket_state" text;/);
  assert.match(sql, /ALTER TABLE "extension_sessions" ADD COLUMN "socket_at" timestamp with time zone;/);
  assert.match(sql, /CHECK \("socket_state" IS NULL OR "socket_state" IN \('open', 'closed', 'dropped'\)\)/);
  assert.match(sql.trim(), /SELECT orchesh_secure_tables\(\);$/);
  const journal = JSON.parse(mig("meta/_journal.json")) as { entries: { idx: number; tag: string }[] };
  assert.ok(journal.entries.some((e) => e.tag === "0050_extension_socket_state"));
});

// shortcut: the single-use rules are checked on a pg-proxy fake that applies the WHERE of each UPDATE, not on a real Postgres — upgrade: run against a throwaway migrated database as the app role
type Row = Record<string, unknown>;
function fakeDb() {
  const tables: Record<string, Row[]> = { browser_viewer_tokens: [], browser_tasks: [], runs: [{ id: RUN, user_id: A, browser_ms: 0, stream_bytes: 0 }], extension_sessions: [] };
  const queries: string[] = [];
  const cond = (q: string, params: unknown[]) => {
    const w = q.slice(q.indexOf(" where ") + 7).replace(/ returning .*$/, "").replace(/ for update$/, "").replace(/ limit \$\d+$/, "");
    const parts = w.replace(/^\(|\)$/g, "").split(" and ");
    return (r: Row) => parts.every((p) => {
      let m = /"(\w+)" = \$(\d+)$/.exec(p);
      if (m) return r[m[1]!] === params[Number(m[2]) - 1];
      m = /"(\w+)" <> \$(\d+)$/.exec(p);
      if (m) return r[m[1]!] !== params[Number(m[2]) - 1];
      m = /"(\w+)" > \$(\d+)$/.exec(p);
      if (m) return new Date(r[m[1]!] as string) > new Date(params[Number(m[2]) - 1] as string);
      m = /"(\w+)" < \$(\d+)$/.exec(p);
      if (m) return new Date(r[m[1]!] as string) < new Date(params[Number(m[2]) - 1] as string);
      m = /"(\w+)" is null$/.exec(p);
      if (m) return r[m[1]!] == null;
      throw new Error(`fake: unknown condition ${p}`);
    });
  };
  const db = drizzle(async (sql, params) => {
    queries.push(sql);
    const t = /(?:from|into|update) "(\w+)"/.exec(sql)?.[1] ?? "";
    const rows = tables[t]!;
    if (sql.startsWith("insert")) {
      const names = [...sql.match(/\(([^)]*)\) values/)![1]!.matchAll(/"(\w+)"/g)].map((m) => m[1]!);
      const slots = sql.match(/values \((.*)\)( returning .*)?$/)![1]!.split(",").map((s) => s.trim());
      const r: Row = { ...(t === "browser_tasks" ? { status: "starting" } : {}), ...Object.fromEntries(names.map((n, i) => [n, /^\$(\d+)$/.test(slots[i]!) ? params[Number(slots[i]!.slice(1)) - 1] : null]).filter(([, v]) => v !== null)) };
      rows.push(r);
      return { rows: sql.includes("returning") ? [[r.id]] : [] };
    }
    if (sql.startsWith("delete")) {
      const hit = cond(sql, params);
      tables[t] = rows.filter((r) => !hit(r));
      return { rows: [] };
    }
    const ret = sql.includes(" returning ") ? [...sql.slice(sql.indexOf(" returning ")).matchAll(/"(\w+)"/g)].map((m) => m[1]!) : [];
    if (sql.startsWith("select")) {
      const cols = [...sql.slice(0, sql.indexOf(" from ")).matchAll(/"(\w+)"/g)].map((m) => m[1]!);
      return { rows: rows.filter(cond(sql, params)).map((r) => cols.map((c) => r[c])) };
    }
    if (sql.startsWith("update")) {
      const hits = rows.filter(cond(sql, params));
      const setPart = sql.slice(sql.indexOf(" set ") + 5, sql.indexOf(" where "));
      for (const r of hits) {
        for (const m of setPart.matchAll(/"(\w+)" = (\$(\d+)|"\w+"\."(\w+)" \+ \$(\d+))/g)) {
          if (m[3]) r[m[1]!] = params[Number(m[3]) - 1];
          else r[m[1]!] = Number(r[m[4]!]) + Number(params[Number(m[5]) - 1]);
        }
      }
      return { rows: hits.map((r) => ret.map((c) => r[c])) };
    }
    throw new Error(`fake: unexpected ${sql}`);
  }, { schema });
  return { tx: db as unknown as Tx, tables, queries };
}

// viewer-token-in-db-single-use
test("viewer token (G5): stored as a hash; spent once; another user's try and an expired token spend nothing", async () => {
  const f = fakeDb();
  const t0 = new Date("2026-12-16T10:00:00Z");
  const { token } = await createViewerToken(f.tx, { userId: A, runId: RUN, now: t0 });
  assert.equal(f.tables.browser_viewer_tokens!.length, 1);
  assert.equal(f.tables.browser_viewer_tokens![0]!.token_hash, sha256(token));
  assert.ok(!JSON.stringify(f.tables).includes(token), "the token itself is never stored");
  const at = (s: number) => new Date(t0.getTime() + s * 1000);
  assert.equal(await claimViewerToken(f.tx, { token, userId: B, now: at(1) }), null, "another user");
  assert.deepEqual(await claimViewerToken(f.tx, { token, userId: A, now: at(2) }), { runId: RUN }, "the owner, first time");
  assert.equal(await claimViewerToken(f.tx, { token, userId: A, now: at(3) }), null, "the same token again");
  const late = await createViewerToken(f.tx, { userId: A, runId: RUN, now: t0 });
  assert.equal(await claimViewerToken(f.tx, { token: late.token, userId: A, now: at(61) }), null, "after 60 s");
  assert.equal(await claimViewerToken(f.tx, { token: "short", userId: A }), null, "a malformed token is refused before any query");
});

// start-ticket-single-use
test("start ticket: a host dials home once within 60 s; a second dial or a late one is refused", async () => {
  const f = fakeDb();
  const t0 = new Date("2026-12-16T10:00:00Z");
  const { ticket, taskId } = await createBrowserTask(f.tx, { userId: A, runId: RUN, launcher: "local", start: { t: "start", run_id: RUN, mode: "training" }, now: t0 });
  assert.ok(!JSON.stringify(f.tables).includes(ticket), "only the hash is stored");
  const at = (s: number) => new Date(t0.getTime() + s * 1000);
  const got = await claimStartTicket(f.tx, { ticket, now: at(5) });
  assert.deepEqual(got && { taskId: got.taskId, userId: got.userId, runId: got.runId }, { taskId, userId: A, runId: RUN });
  assert.equal(f.tables.browser_tasks![0]!.status, "live");
  assert.equal(await claimStartTicket(f.tx, { ticket, now: at(6) }), null, "single use");
  const late = await createBrowserTask(f.tx, { userId: A, runId: RUN, launcher: "local", start: {}, now: t0 });
  assert.equal(await claimStartTicket(f.tx, { ticket: late.ticket, now: at(61) }), null, "expired after 60 s");
});

// meter-deltas
test("meter (G9): the host's cumulative report adds only its growth to the run; a repeated or smaller report adds nothing", async () => {
  const f = fakeDb();
  const { taskId } = await createBrowserTask(f.tx, { userId: A, runId: RUN, launcher: "local", start: {} });
  Object.assign(f.tables.browser_tasks![0]!, { browser_ms: 0, stream_bytes: 0 });
  assert.deepEqual(await meterBrowserTask(f.tx, { taskId, browserMs: 15_000, streamBytes: 4000 }), { runId: RUN, dMs: 15_000, dBytes: 4000 });
  assert.deepEqual(await meterBrowserTask(f.tx, { taskId, browserMs: 15_000, streamBytes: 4000 }), { runId: RUN, dMs: 0, dBytes: 0 });
  assert.deepEqual(await meterBrowserTask(f.tx, { taskId, browserMs: 10_000, streamBytes: 1 }), { runId: RUN, dMs: 0, dBytes: 0 }, "late, smaller");
  assert.deepEqual(await meterBrowserTask(f.tx, { taskId, browserMs: 30_000, streamBytes: 5000 }), { runId: RUN, dMs: 15_000, dBytes: 1000 });
  assert.deepEqual([f.tables.runs![0]!.browser_ms, f.tables.runs![0]!.stream_bytes], [30_000, 5000]);
});

// one-device-per-run-revoked
test("device (G6): run end revokes only the devices bound to that run", async () => {
  const f = fakeDb();
  f.tables.extension_sessions!.push({ id: "d1", run_id: RUN, status: "active" }, { id: "d2", run_id: null, status: "active" }, { id: "d3", run_id: RUN, status: "revoked" });
  assert.deepEqual(await revokeRunDevices(f.tx, RUN), ["d1"]);
  assert.deepEqual(f.tables.extension_sessions!.map((d) => d.status), ["revoked", "active", "revoked"], "the user's own extension (no run) stays");
});
