import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeAddress, normalizeUrl, targetHash } from "./targets";

const env = { BETTER_AUTH_SECRET: "unit-test-secret-aaaaaaaaaaaaaaaaaaaa" };

test("targetHash: same input same hash; per user and per kind it differs; the address is not in it", () => {
  const a = targetHash("u1", "email", "a@x.in", env);
  assert.equal(a, targetHash("u1", "email", "a@x.in", env));
  assert.notEqual(a, targetHash("u2", "email", "a@x.in", env));
  assert.notEqual(a, targetHash("u1", "http", "a@x.in", env));
  assert.notEqual(a, targetHash("u1", "email", "b@x.in", env));
  assert.notEqual(a, targetHash("u1", "email", "a@x.in", { BETTER_AUTH_SECRET: "another-secret-bbbbbbbbbbbbbbbbbbbb" }));
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.ok(!a.includes("x.in"));
  assert.throws(() => targetHash("u1", "email", "a@x.in", {}));
});

test("normalizing", () => {
  assert.equal(normalizeAddress("  Chinnu@Example.COM "), "chinnu@example.com");
  assert.equal(normalizeUrl(new URL("https://Hooks.Example.com/a/b/?q=1#f")), "https://hooks.example.com/a/b?q=1");
  assert.notEqual(normalizeUrl(new URL("https://hooks.example.com/a?token=1")), normalizeUrl(new URL("https://hooks.example.com/a?token=2")), "the query is part of the target (L3)");
  assert.equal(normalizeUrl(new URL("https://h.example.com:8443/")), "https://h.example.com:8443");
});
