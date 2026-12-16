/**
 * Credits (0044): the tables, their RLS and the seeded prices / plans, proved from the migration text (no database in the
 * gate, as message-feedback.test.ts). The bench (credits.bench.ts) runs the same migration on PGlite with the real roles.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { getTableColumns } from "drizzle-orm";
import { creditLedger, plans, priceBook, runs, subscriptions } from "./schema.ts";

const mig = (f: string) => readFileSync(resolve(import.meta.dirname, "../migrations", f), "utf8");
const SQL = mig("0044_credits.sql");

test("0044 is in the journal, after 0043 (drizzle orders by `when`)", () => {
  const j = JSON.parse(mig("meta/_journal.json")) as { entries: { idx: number; tag: string; when: number }[] };
  const e = j.entries.find((x) => x.tag === "0044_credits");
  const before = j.entries.find((x) => x.tag === "0043_message_feedback");
  assert.ok(e && before);
  assert.equal(e.idx, j.entries.indexOf(e));
  assert.ok(e.when > before.when);
});

test("RLS: credit_ledger and subscriptions are owned; the ledger is append-only, subscriptions read-only, top-ups never by the app", () => {
  assert.match(SQL, /CREATE TABLE "credit_ledger"[\s\S]*"user_id" uuid NOT NULL REFERENCES "users"\("id"\)/);
  assert.match(SQL, /CREATE TABLE "subscriptions"[\s\S]*"user_id" uuid NOT NULL REFERENCES "users"\("id"\)/);
  assert.match(SQL, /IF t IN \('audit_log', 'run_trail', 'credit_ledger'\) THEN\s+EXECUTE format\('GRANT SELECT, INSERT ON %I TO orchesh_app', t\);/);
  assert.match(SQL, /ELSIF t = 'subscriptions' THEN\s+EXECUTE format\('GRANT SELECT ON %I TO orchesh_app', t\);/);
  assert.match(SQL, /CREATE POLICY "credit_ledger_app_no_topup" ON "credit_ledger" AS RESTRICTIVE FOR INSERT TO orchesh_app WITH CHECK \("kind" <> 'topup'\)/);
  assert.match(SQL, /SELECT orchesh_secure_tables\(\);/);
  assert.match(SQL, /CONSTRAINT "credit_ledger_idempotency_key_unique" UNIQUE \("idempotency_key"\)/);
  // the jobs-only tables of 0033 stay jobs-only
  assert.match(SQL, /ELSIF t IN \('verifications', 'blob_deletes', 'run_jwt_uses', 'page_sessions', 'page_text_hashes'\) THEN\s+NULL;/);
});

test("D6: no payment provider: subscriptions keep provider and provider_id nullable, and no gateway column exists", () => {
  assert.match(SQL, /"provider" text,\n\s+"provider_id" text,/);
  assert.doesNotMatch(SQL, /razorpay|stripe|card_number|secret/i);
});

test("D3 plans and the list prices are seeded", () => {
  for (const row of ["('free', 'Free', 'monthly', 500, 0, NULL, 0)", "('starter', 'Starter', 'monthly', 3400, 999, NULL, 1)",
    "('pro', 'Pro', 'monthly', 10000, 2999, NULL, 2)", "('business', 'Business', 'monthly', 27000, 7999, NULL, 3)", "('topup', 'Top-up pack', 'topup', 1000, 349, 12, 4)"]) {
    assert.ok(SQL.includes(row), row);
  }
  for (const row of ["('claude-opus-5-5', 'mtok_input', 4,", "('claude-opus-5-5', 'mtok_output', 20,", "('claude-sonnet-5-5', 'mtok_cache_read', 0.10,",
    "('claude-haiku-5-5', 'mtok_cache_write', 0.125,", "('browser', 'start', 0.005,", "('browser', 'minute', 0.001,"]) {
    assert.ok(SQL.includes(row), row);
  }
});

test("the drizzle schema names the same columns as the migration", () => {
  const cols = (t: Parameters<typeof getTableColumns>[0]) => Object.values(getTableColumns(t)).map((c) => c.name);
  for (const c of cols(creditLedger)) assert.match(SQL, new RegExp(`CREATE TABLE "credit_ledger"[\\s\\S]*"${c}"`), c);
  for (const c of cols(subscriptions)) assert.match(SQL, new RegExp(`CREATE TABLE "subscriptions"[\\s\\S]*"${c}"`), c);
  for (const c of cols(plans)) assert.match(SQL, new RegExp(`CREATE TABLE "plans"[\\s\\S]*"${c}"`), c);
  for (const c of cols(priceBook)) assert.match(SQL, new RegExp(`CREATE TABLE "price_book"[\\s\\S]*"${c}"`), c);
  const r = cols(runs);
  for (const c of ["credits_reserved", "credits_charged", "credits_mode"]) {
    assert.ok(r.includes(c), c);
    assert.match(SQL, new RegExp(`ALTER TABLE "runs" ADD COLUMN "${c}"`));
  }
});
