// CORE2-6 (D-live1): the server's build id is computed once at start; git missing is fine; HEAD moved = restart needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BUILD_ID_RE, zBuildInfo } from "@orchesh/shared";
import { buildBody, computeBuild, type Git } from "./build-info.ts";

const at = new Date("2026-12-06T14:32:05Z");
const git = (sha: string | null, dirty: boolean): Git => ({ sha: () => sha, dirty: () => dirty });

test("the id holds the short sha, the dirty flag and the start time", () => {
  const b = computeBuild(git("310a956", true), at);
  assert.equal(b.id, "310a956+dirty@1206-143205");
  assert.match(b.id, BUILD_ID_RE);
  assert.equal(b.startedAt, at.toISOString());
});

test("no git (production image, no .git): falls back to FINORCH_GIT_SHA, else nogit", () => {
  assert.equal(computeBuild(null, at, {}).id, "nogit@1206-143205");
  assert.equal(computeBuild(git(null, false), at, {}).sha, null);
  assert.equal(computeBuild(null, at, { FINORCH_GIT_SHA: "ABCDEF1234567890" }).id, "abcdef1@1206-143205");
  assert.equal(computeBuild(null, at, { FINORCH_GIT_SHA: "not a sha" }).id, "nogit@1206-143205", "junk is ignored");
});

test("a git that throws counts as no git", () => {
  const broken: Git = { sha: () => { throw new Error("spawn git ENOENT"); }, dirty: () => { throw new Error("x"); } };
  assert.equal(computeBuild(broken, at, {}).id, "nogit@1206-143205");
});

test("the /api/build body parses with the shared schema; head_moved only in dev", () => {
  const b = computeBuild(git("310a956", false), at);
  const dev = buildBody(b, { dev: true, head: "4b1c2d3", minExt: "" });
  assert.deepEqual(zBuildInfo.parse(dev), dev);
  assert.equal(dev.head_moved, true, "HEAD is another commit than the one the server started on");
  assert.equal(dev.min_ext_version, null);
  assert.equal(buildBody(b, { dev: true, head: "310a956", minExt: undefined }).head_moved, false);
  assert.equal(buildBody(b, { dev: true, head: null, minExt: undefined }).head_moved, false, "git gone: unknown, not moved");
  const prod = buildBody(b, { dev: false, head: "4b1c2d3", minExt: "0.2.0" });
  assert.equal("head_moved" in prod, false);
  assert.equal(prod.min_ext_version, "0.2.0");
});
