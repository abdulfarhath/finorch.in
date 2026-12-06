/**
 * C1 (D-conn1): the `connections` and `connector_calls` stores. Migration 0017 makes both tables owned and secured
 * (RLS owner_only); the token set is sealed with the row id as aad; a pending "send" call is taken once.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/pg-proxy";
import { withUser, type Db } from "./client.ts";
import {
  CALL_TTL_MS, claimConnectorCall, createConnectorCall, declineConnectorCall, deleteConnection, finishConnectorCall, getConnection,
  listConnections, openTokens, saveTokens, setStatus, valueStamps,
} from "./connections.ts";
import * as schema from "./schema.ts";

process.env.KEY_PROVIDER = "local";
process.env.LOCAL_MASTER_KEY = randomBytes(32).toString("base64");

const A = "0190a000-0000-7000-8000-000000000031";
const B = "0190a000-0000-7000-8000-000000000032";
const mig = (f: string) => readFileSync(resolve(import.meta.dirname, "../migrations", f), "utf8");

test("migration 0017: owned tables, provider and status checks, one link per user and provider, secured", () => {
  const sql = mig("0017_connections.sql");
  assert.match(sql, /ALTER TYPE "session_value_source" ADD VALUE IF NOT EXISTS 'connector'/);
  assert.match(sql, /CREATE TABLE "connections"[\s\S]*"user_id" uuid NOT NULL REFERENCES "users"\("id"\)[\s\S]*"token_ciphertext" text NOT NULL/);
  assert.match(sql, /CHECK \("status" IN \('connected', 'expired', 'revoked', 'error'\)\)/);
  assert.match(sql, /CREATE UNIQUE INDEX "connections_user_provider" ON "connections" \("user_id", "provider"\)/);
  assert.match(sql, /CREATE TABLE "connector_calls"[\s\S]*"user_id" uuid NOT NULL REFERENCES "users"\("id"\)/);
  assert.match(sql.trim(), /SELECT orchesh_secure_tables\(\);$/);
  const journal = JSON.parse(mig("meta/_journal.json")) as { entries: { idx: number; tag: string }[] };
  // The migration is in the journal at its index (a later migration may follow it).
  assert.equal(journal.entries.find((e) => e.tag === "0017_connections")?.idx, 17);
  assert.deepEqual(journal.entries.map((e) => e.idx), journal.entries.map((_, i) => i), "indexes run 0..n with no gap");
  // D-rev13 (0018): value stamps and the 'expired' call status.
  const m18 = mig("0018_connector_call_checks.sql");
  assert.match(m18, /ADD COLUMN "value_stamps" jsonb/);
  assert.match(m18, /CHECK \("status" IN \('pending', 'running', 'done', 'declined', 'failed', 'expired'\)\)/);
  assert.equal(journal.entries.find((e) => e.tag === "0018_connector_call_checks")?.idx, 18);
});

type Row = Record<string, unknown>;

// shortcut: RLS is proved from the migration text and a fake that applies owner_only, not on a real Postgres — upgrade: run this test against a throwaway migrated database as the app role
/**
 * A tiny fake Postgres for the SQL drizzle sends for these two tables: insert / select / update / delete with
 * `"col" = $n` conditions joined by `and`. It applies owner_only with the transaction's `app.user_id`.
 */
function fakeDb() {
  const tables: Record<string, Row[]> = { connections: [], connector_calls: [], session_values: [], session_files: [] };
  const sqls: string[] = [];
  let me: string | null = null;
  // `"t"."c" = $n` and (D-rev13) `"t"."c" in ($n, $m)` joined by `and`.
  const conds = (where: string | undefined, params: unknown[]): (readonly [string, unknown[]])[] => [
    ...[...(where ?? "").matchAll(/"(\w+)"\."(\w+)" = \$(\d+)/g)].map((m) => [m[2]!, [params[Number(m[3]) - 1]]] as [string, unknown[]]),
    ...[...(where ?? "").matchAll(/"(\w+)"\."(\w+)" in \(([^)]*)\)/g)].map((m) => [m[2]!, [...m[3]!.matchAll(/\$(\d+)/g)].map((x) => params[Number(x[1]) - 1])] as [string, unknown[]]),
  ];
  const match = (r: Row, cs: (readonly [string, unknown[]])[]) => r.user_id === me && cs.every(([k, vs]) => vs.includes(r[k]));
  const cols = (list: string) => [...list.matchAll(/"(\w+)"/g)].map((m) => m[1]!);
  const db = drizzle(async (sql, params) => {
    sqls.push(sql);
    if (/^(begin|commit|rollback)/i.test(sql)) { me = null; return { rows: [] }; }
    if (sql.includes("set_config('app.user_id'")) { me = params[0] as string; return { rows: [] }; }
    let m = /^insert into "(\w+)" \(([^)]*)\) values \((.*)\)$/.exec(sql);
    if (m) {
      const names = cols(m[2]!);
      const slots = m[3]!.split(", ");
      const r: Row = Object.fromEntries(names.map((k, i) => {
        const s = slots[i]!;
        const p = /^\$(\d+)$/.exec(s);
        return [k, p ? params[Number(p[1]) - 1] : s === "app_user_id()" ? me : null];
      }));
      if (!me || r.user_id !== me) throw new Error("new row violates row-level security policy");
      const t = tables[m[1]!]!;
      if (m[1] === "connections" && t.some((x) => x.user_id === r.user_id && x.provider === r.provider)) throw new Error("duplicate key");
      if (m[1] === "connections" || m[1] === "connector_calls") r.status ??= m[1] === "connections" ? "connected" : "pending";
      r.created_at ??= new Date().toISOString();
      t.push(r);
      return { rows: [] };
    }
    m = /^select (.*?) from "(\w+)"(?: where (.*?))?(?: order by .*?)?(?: limit \$\d+)?(?: for update)?$/.exec(sql);
    if (m) {
      const out = tables[m[2]!]!.filter((r) => match(r, conds(m![3], params)));
      return { rows: out.map((r) => cols(m![1]!).map((k) => r[k] ?? null)) };
    }
    m = /^update "(\w+)" set (.*?) where (.*?)(?: returning (.*))?$/.exec(sql);
    if (m) {
      const sets = [...m[2]!.matchAll(/"(\w+)" = \$(\d+)/g)].map((x) => [x[1]!, params[Number(x[2]) - 1]] as const);
      const hit = tables[m[1]!]!.filter((r) => match(r, conds(m![3], params)));
      for (const r of hit) for (const [k, v] of sets) r[k] = v;
      return { rows: m[4] ? hit.map((r) => cols(m![4]!).map((k) => r[k] ?? null)) : [] };
    }
    m = /^delete from "(\w+)" where (.*?)(?: returning (.*))?$/.exec(sql);
    if (m) {
      const cs = conds(m[2], params);
      const hit = tables[m[1]!]!.filter((r) => match(r, cs));
      tables[m[1]!] = tables[m[1]!]!.filter((r) => !hit.includes(r));
      return { rows: m[3] ? hit.map((r) => cols(m![3]!).map((k) => r[k] ?? null)) : [] };
    }
    throw new Error(`unexpected query: ${sql}`);
  }, { schema });
  return { db: { transaction: (fn: (tx: typeof db) => Promise<unknown>) => { me = null; return fn(db); } } as unknown as Db, tables, sqls };
}

test("tokens are sealed with the row id; a user sees and changes only own links", async () => {
  const { db, tables } = fakeDb();
  const as = <T>(u: string, fn: Parameters<typeof withUser<T>>[2]) => withUser(db, u, fn);
  const id = await as(A, (tx) => saveTokens(tx, "demo", { access_token: "AT-secret-1", refresh_token: "RT-secret-1", expires_at: 5 }, { scopes: ["read"], accountLabel: "  ca@firm.example  " }));
  const stored = tables.connections![0]!;
  assert.equal(stored.id, id);
  assert.ok(!String(stored.token_ciphertext).includes("secret"), "the token is not stored as plain text");
  const row = (await as(A, (tx) => getConnection(tx, "demo")))!;
  assert.equal(row.accountLabel, "ca@firm.example");
  assert.deepEqual(await openTokens(row), { access_token: "AT-secret-1", refresh_token: "RT-secret-1", expires_at: 5 });
  await assert.rejects(openTokens({ ...row, id: "0190a000-0000-7000-8000-0000000000ff" }), "a ciphertext moved to another row does not open");

  assert.equal(await as(B, (tx) => getConnection(tx, "demo")), null, "B does not see A's link");
  assert.deepEqual(await as(B, (tx) => listConnections(tx)), []);
  assert.equal(await as(B, (tx) => deleteConnection(tx, "demo")), false, "B cannot remove A's link");

  // Saving again keeps the row id (aad), sets connected.
  await as(A, (tx) => setStatus(tx, "demo", "expired"));
  assert.equal((await as(A, (tx) => listConnections(tx)))[0]!.status, "expired");
  const again = await as(A, (tx) => saveTokens(tx, "demo", { access_token: "AT-2" }, { scopes: [], accountLabel: null }));
  assert.equal(again, id);
  const info = (await as(A, (tx) => listConnections(tx)))[0]!;
  assert.equal(info.status, "connected");
  assert.ok(!("tokenCiphertext" in info), "a list never carries the token");
  assert.equal(await as(A, (tx) => deleteConnection(tx, "demo")), true);
  assert.equal(await as(A, (tx) => getConnection(tx, "demo")), null);
  await assert.rejects(as(A, (tx) => getConnection(tx, "Bad Id")), /bad provider/);
});

test("a send call is taken once, only in its chat; a declined call cannot run", async () => {
  const { db } = fakeDb();
  const as = <T>(u: string, fn: Parameters<typeof withUser<T>>[2]) => withUser(db, u, fn);
  const chat = "0190a000-0000-7000-8000-0000000000c1";
  const id = await as(A, (tx) => createConnectorCall(tx, { chatId: chat, sessionId: "s1", tool: "demo.send_note", input: { to: "session.client_email" } }));
  assert.equal(await as(A, (tx) => claimConnectorCall(tx, id, "0190a000-0000-7000-8000-0000000000c2")), null, "another chat");
  assert.equal(await as(B, (tx) => claimConnectorCall(tx, id, chat)), null, "another user");
  const got = await as(A, (tx) => claimConnectorCall(tx, id, chat));
  assert.ok(got && got !== "expired");
  assert.equal(got.tool, "demo.send_note");
  assert.equal(await as(A, (tx) => claimConnectorCall(tx, id, chat)), null, "a replayed Yes does nothing");
  const id2 = await as(A, (tx) => createConnectorCall(tx, { chatId: chat, sessionId: "s1", tool: "demo.send_note", input: {} }));
  assert.equal(await as(A, (tx) => declineConnectorCall(tx, id2, chat)), true);
  assert.equal(await as(A, (tx) => claimConnectorCall(tx, id2, chat)), null, "No closes it");
});

test("D-rev13: an old call expires on Yes; a running call is never taken again; stamps travel with the call; rows lock for a refresh", async () => {
  const { db, tables, sqls } = fakeDb();
  const as = <T>(u: string, fn: Parameters<typeof withUser<T>>[2]) => withUser(db, u, fn);
  const chat = "0190a000-0000-7000-8000-0000000000c1";
  // Older than 30 minutes: closed as expired, never runs, a second Yes finds nothing.
  const old = await as(A, (tx) => createConnectorCall(tx, { chatId: chat, sessionId: "s1", tool: "demo.send_note", input: {} }));
  assert.equal(await as(A, (tx) => claimConnectorCall(tx, old, chat, Date.now() + CALL_TTL_MS + 1000)), "expired");
  assert.equal(tables.connector_calls!.find((r) => r.id === old)!.status, "expired");
  assert.equal(await as(A, (tx) => claimConnectorCall(tx, old, chat)), null);
  // The stamps taken at ask time come back with the claim.
  const id = await as(A, (tx) => createConnectorCall(tx, { chatId: chat, sessionId: "s1", tool: "demo.send_note", input: { note: "session.pan" }, valueStamps: { "session.pan": "h1" } }));
  const got = await as(A, (tx) => claimConnectorCall(tx, id, chat));
  assert.ok(got && got !== "expired");
  assert.deepEqual(got.valueStamps, { "session.pan": "h1" });
  // A crash after the send leaves it running: never pending again, so a second Yes never sends twice.
  assert.equal(tables.connector_calls!.find((r) => r.id === id)!.status, "running");
  assert.equal(await as(A, (tx) => claimConnectorCall(tx, id, chat)), null);
  await as(A, (tx) => finishConnectorCall(tx, id, "done"));
  assert.equal(tables.connector_calls!.find((r) => r.id === id)!.status, "done");
  await as(A, (tx) => finishConnectorCall(tx, id, "failed"));
  assert.equal(tables.connector_calls!.find((r) => r.id === id)!.status, "done", "only a running call finishes");

  // Labels and stamps of named values (never the value), own rows only.
  tables.session_values!.push({ user_id: A, session_id: "s1", name: "session.pan", label: "PAN", text_hash: "h1" });
  tables.session_files!.push({ user_id: A, session_id: "s1", name: "file.gstr1", file_name: "gstr1.json", sha256: "f1" });
  tables.session_values!.push({ user_id: B, session_id: "s1", name: "session.gstin", label: "GSTIN", text_hash: "h2" });
  const st = await as(A, (tx) => valueStamps(tx, "s1", ["session.pan", "file.gstr1", "session.gstin", "session.none"]));
  assert.deepEqual([...st], [["session.pan", { label: "PAN", stamp: "h1" }], ["file.gstr1", { label: "gstr1.json", stamp: "f1" }]]);

  // A refresh reads the link FOR UPDATE.
  await as(A, (tx) => saveTokens(tx, "demo", { access_token: "AT-1" }, { scopes: [], accountLabel: null }));
  assert.ok(await as(A, (tx) => getConnection(tx, "demo", { forUpdate: true })));
  assert.match(sqls.at(-1)!, / for update$/);
});
