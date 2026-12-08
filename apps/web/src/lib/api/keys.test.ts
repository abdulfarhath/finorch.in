/** #15: key shape, hash-only lookup, revoke, Bearer parsing (no database: the lookup is injected). */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { API_KEY_RE } from "./contract";
import { bearerKey, findCaller, lastUsedDue, newApiKey } from "./keys";

test("a new key: fo_<prefix>_<43>, 256 random bits, the hash is its sha256", () => {
  const a = newApiKey();
  const b = newApiKey();
  assert.match(a.key, API_KEY_RE);
  assert.notEqual(a.key, b.key);
  assert.equal(a.key.split("_")[1], a.prefix);
  assert.equal(a.hash, createHash("sha256").update(a.key).digest("hex"));
});

test("findCaller looks up by the hash only; a revoked key is no caller", async () => {
  const { key, hash } = newApiKey();
  const seen: string[] = [];
  const row = { id: "k", userId: "u", prefix: "p", scopes: ["runs:read"], ratePerMin: 5, lastUsedAt: null, revokedAt: null as Date | null };
  const lookup = async (h: string) => { seen.push(h); return h === hash ? row : undefined; };
  assert.equal((await findCaller(lookup, key))?.userId, "u");
  assert.deepEqual(seen, [hash], "only the hash is passed to the store");
  row.revokedAt = new Date();
  assert.equal(await findCaller(lookup, key), null);
});

test("Bearer parsing takes only a key-shaped token", () => {
  const { key } = newApiKey();
  const req = (h: string) => new Request("http://x/", { headers: { authorization: h } });
  assert.equal(bearerKey(req(`Bearer ${key}`)), key);
  assert.equal(bearerKey(req(`bearer ${key}`)), key, "the scheme is case-insensitive (RFC 7235)");
  for (const h of ["", key, `Basic ${key}`, `Bearer ${key}x`, "Bearer fo_short_x"]) assert.equal(bearerKey(req(h)), null, h);
});

test("last_used_at is written at most once a minute", () => {
  const t = new Date("2026-12-08T10:00:00Z");
  assert.equal(lastUsedDue(null, t), true);
  assert.equal(lastUsedDue(new Date(t.getTime() - 30_000), t), false);
  assert.equal(lastUsedDue(new Date(t.getTime() - 60_000), t), true);
});
