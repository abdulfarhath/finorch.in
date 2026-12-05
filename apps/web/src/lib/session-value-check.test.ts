/**
 * Review fix 6: the follow-up context (the chat's earlier goal) gets the same session value check as a turn: a
 * bind-hash compare against the session's values (hashes only, nothing decrypted). No database: a pg-proxy fake.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/pg-proxy";
import { bindHash, type Tx } from "@orchesh/db";
import { sessionValueCheck } from "./session-value-check";

const SESSION = "0190a000-0000-7000-8000-000000000041";
const SALT = "salt-1";

test("isValue is true only for a session value (case and spaces do not count), by bind hash", async () => {
  const seen: unknown[][] = [];
  const db = drizzle(async (sql, params) => {
    seen.push(params);
    if (sql.includes(`from "work_sessions"`)) return { rows: [[SALT]] };
    if (sql.includes(`from "session_values"`)) return { rows: [[bindHash(SALT, "Ravi Kumar")]] };
    throw new Error(`unexpected query: ${sql}`);
  });
  const isValue = await sessionValueCheck(db as unknown as Tx, SESSION);
  assert.equal(isValue("ravi  KUMAR"), true);
  assert.equal(isValue("chinnu"), false);
  assert.ok(seen.every((p) => p.includes(SESSION)), "only this session's rows");
});

test("no session row: every text counts as a value (fail closed)", async () => {
  const db = drizzle(async () => ({ rows: [] }));
  const isValue = await sessionValueCheck(db as unknown as Tx, SESSION);
  assert.equal(isValue("anything"), true);
});
