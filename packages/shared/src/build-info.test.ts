// CORE2-6 live state: the build id shape, the stale compare and the /api/build body schema (D-live1).
import assert from "node:assert/strict";
import { test } from "node:test";
import { BUILD_ID_RE, buildStale, formatBuildId, versionBelow, zBuildInfo } from "./build-info.ts";

const at = new Date("2026-12-06T14:32:05.123Z");

test("build id = short sha + dirty flag + server start time (UTC)", () => {
  assert.equal(formatBuildId({ sha: "310a956", dirty: false, startedAt: at }), "310a956@1206-143205");
  assert.equal(formatBuildId({ sha: "310a956", dirty: true, startedAt: at }), "310a956+dirty@1206-143205");
  assert.equal(formatBuildId({ sha: null, dirty: false, startedAt: at }), "nogit@1206-143205", "no git: still an id");
  for (const id of ["310a956@1206-143205", "310a956+dirty@1206-143205", "nogit@1206-143205", "abcdef012345@0101-000000"])
    assert.match(id, BUILD_ID_RE, id);
  for (const bad of ["310a956", "310A956@1206-143205", "xyz@1206-143205", "310a956@1206-14320", "310a956 @1206-143205"])
    assert.doesNotMatch(bad, BUILD_ID_RE, bad);
});

test("two starts of the same commit one second apart get different ids", () => {
  const a = formatBuildId({ sha: "310a956", dirty: false, startedAt: at });
  const b = formatBuildId({ sha: "310a956", dirty: false, startedAt: new Date(at.getTime() + 1000) });
  assert.notEqual(a, b);
});

test("stale only when the page's id and the server's id are both known and differ", () => {
  assert.equal(buildStale("310a956@1206-143205", "310a956@1206-143205"), false);
  assert.equal(buildStale("310a956@1206-143205", "4b1c2d3@1206-150000"), true);
  assert.equal(buildStale("310a956@1206-143205", "310a956@1206-150000"), true, "a restart of the same commit is newer too");
  assert.equal(buildStale(null, "310a956@1206-143205"), false, "no baseline yet");
  assert.equal(buildStale("310a956@1206-143205", null), false, "server not reachable: not stale");
});

test("versionBelow compares dotted integers; no minimum = never below", () => {
  assert.equal(versionBelow("0.1.0", null), false);
  assert.equal(versionBelow("0.1.0", ""), false);
  assert.equal(versionBelow("0.1.0", "0.1.0"), false);
  assert.equal(versionBelow("0.1.0", "0.2"), true);
  assert.equal(versionBelow("1.0", "0.9.9"), false);
  assert.equal(versionBelow("0.1", "0.1.0.1"), true);
  assert.equal(versionBelow("dev", "0.1.0"), true, "not dotted integers = too old");
  assert.equal(versionBelow("0.1.0", "x"), false, "a bad minimum never blocks the panel");
});

test("zBuildInfo accepts the /api/build body and refuses a wrong id", () => {
  const ok = {
    id: "310a956+dirty@1206-143205", sha: "310a956", dirty: true, started_at: at.toISOString(),
    min_ext_version: null, head_moved: false,
  };
  assert.deepEqual(zBuildInfo.parse(ok), ok);
  assert.ok(zBuildInfo.safeParse({ ...ok, head_moved: undefined }).success, "head_moved is dev only");
  assert.ok(zBuildInfo.safeParse({ ...ok, extra: 1 }).success, "a newer server may add fields");
  assert.equal(zBuildInfo.safeParse({ ...ok, id: "<script>" }).success, false);
  assert.equal(zBuildInfo.safeParse({ ...ok, sha: "ZZZ" }).success, false);
  assert.equal(zBuildInfo.safeParse({ ...ok, min_ext_version: "1".repeat(41) }).success, false);
});
