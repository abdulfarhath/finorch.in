/**
 * D-156: "notify me" notes on connectors. Migration 0016 makes the table owned and secured (RLS owner_only, as
 * feedback.test.ts proves for 0010), and the store reads and writes only through a transaction that names the user.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/pg-proxy";
import * as schema from "./schema.ts";
import { listConnectorInterest, toggleConnectorInterest } from "./connector-interest.ts";
import { withUser, type Db } from "./client.ts";

const A = "0190a000-0000-7000-8000-000000000021";
const B = "0190a000-0000-7000-8000-000000000022";
const mig = (f: string) => readFileSync(resolve(import.meta.dirname, "../migrations", f), "utf8");

test("RLS: connector_interest is owned, id-checked, one row per user and connector, and secured", () => {
  const sql = mig("0016_connector_interest.sql");
  assert.match(sql, /CREATE TABLE "connector_interest"[\s\S]*"user_id" uuid NOT NULL REFERENCES "users"\("id"\)/);
  assert.match(sql, /CHECK \("connector" ~ '\^\[a-z0-9-\]\{2,40\}\$'\)/);
  assert.match(sql, /CREATE UNIQUE INDEX "connector_interest_user_connector" ON "connector_interest" \("user_id", "connector"\)/);
  assert.match(sql.trim(), /SELECT orchesh_secure_tables\(\);$/);
  const journal = JSON.parse(mig("meta/_journal.json")) as { entries: { idx: number; tag: string }[] };
  // The migration is in the journal at its index (a later migration may follow it).
  assert.equal(journal.entries.find((e) => e.tag === "0016_connector_interest")?.idx, 16);
  assert.deepEqual(journal.entries.map((e) => e.idx), journal.entries.map((_, i) => i), "indexes run 0..n with no gap");
});

// shortcut: RLS is proved from the migration text and a fake that applies owner_only, not on a real Postgres — upgrade: run this test against a throwaway migrated database as the app role
/** A fake Postgres that applies owner_only to `connector_interest` with the transaction's `app.user_id`. */
function fakeDb() {
  let rows: { id: string; user_id: string; connector: string }[] = [];
  let me: string | null = null;
  let n = 0;
  const db = drizzle(async (sql, params) => {
    const q = sql.toLowerCase();
    if (/^(begin|commit|rollback)/.test(q)) { me = null; return { rows: [] }; }
    if (q.includes("set_config('app.user_id'")) { me = params[0] as string; return { rows: [] }; }
    const mine = rows.filter((r) => r.user_id === me);
    if (q.startsWith(`insert into "connector_interest"`)) {
      const names = [...q.match(/^insert into "connector_interest" \(([^)]*)\)/)![1]!.matchAll(/"(\w+)"/g)].map((m) => m[1]!);
      const slots = q.match(/values \(([^)]*)\)/)![1]!.split(",").map((s) => s.trim());
      const r = Object.fromEntries(names.map((k, i) => {
        const m = /^\$(\d+)$/.exec(slots[i]!);
        return [k, m ? params[Number(m[1]) - 1] : null];
      })) as { user_id: string; connector: string };
      if (r.user_id !== me) throw new Error("new row violates row-level security policy");
      if (!mine.some((x) => x.connector === r.connector)) rows.push({ id: `id${++n}`, user_id: r.user_id, connector: r.connector });
      return { rows: [] };
    }
    if (q.startsWith(`delete from "connector_interest"`)) {
      rows = rows.filter((r) => !(r.user_id === me && r.id === params[0]));
      return { rows: [] };
    }
    if (q.includes(`from "connector_interest"`) && q.includes(`"connector" = `)) {
      return { rows: mine.filter((r) => r.connector === params[1] && r.user_id === params[0]).map((r) => [r.id]) };
    }
    if (q.includes(`from "connector_interest"`)) return { rows: mine.map((r) => [r.connector]) };
    throw new Error(`unexpected query: ${sql}`);
  }, { schema });
  return { transaction: (fn: (tx: typeof db) => Promise<unknown>) => { me = null; return fn(db); } } as unknown as Db;
}

test("a note toggles on and off, and one user's notes are not another's", async () => {
  const db = fakeDb();
  const flip = (user: string, id: string) => withUser(db, user, (tx) => toggleConnectorInterest(tx, user, id));
  const list = (user: string) => withUser(db, user, (tx) => listConnectorInterest(tx));
  assert.equal(await flip(A, "gmail"), true);
  assert.equal(await flip(A, "tally"), true);
  assert.deepEqual((await list(A)).sort(), ["gmail", "tally"]);
  assert.deepEqual(await list(B), [], "B sees none of A's notes");
  assert.equal(await flip(B, "gmail"), true, "B's own note");
  assert.equal(await flip(A, "gmail"), false, "pressing again takes A's note away");
  assert.deepEqual(await list(A), ["tally"]);
  assert.deepEqual(await list(B), ["gmail"], "B's note stays");
  await assert.rejects(withUser(db, A, (tx) => toggleConnectorInterest(tx, B, "slack")),
    (e: Error) => /row-level security/.test(String(e.cause ?? e.message)), "A cannot write a row for B");
  await assert.rejects(withUser(db, A, (tx) => toggleConnectorInterest(tx, A, "Bad Id!")), /bad connector id/);
});
