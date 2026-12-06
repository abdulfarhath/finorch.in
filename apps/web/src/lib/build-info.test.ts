// CORE2-6 (D-live1): the server's build id is computed once at start; git missing is fine; HEAD moved = restart needed.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { BUILD_ID_RE, zBuildInfo } from "@orchesh/shared";
import { buildBody, computeBuild, type Git, readHeadSha } from "./build-info.ts";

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
  const noBinary: Git = { sha: () => "310a956", dirty: () => { throw new Error("spawn git ENOENT"); } };
  assert.equal(computeBuild(noBinary, at, {}).id, "310a956@1206-143205", "sha from the files stays without a git binary");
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

// D-rev15: HEAD is read from the .git files (no git process on the request path): plain repo, worktree, packed refs.
const tmp = mkdtempSync(join(tmpdir(), "git-head-"));
after(() => rmSync(tmp, { recursive: true, force: true }));
const SHA_A = "310a956aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SHA_B = "4b1c2d3bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const file = (p: string, text: string) => {
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, text);
};

test("readHeadSha: a branch with a loose ref, found from a sub folder", () => {
  const repo = join(tmp, "plain");
  file(join(repo, ".git", "HEAD"), "ref: refs/heads/main\n");
  file(join(repo, ".git", "refs", "heads", "main"), `${SHA_A}\n`);
  mkdirSync(join(repo, "apps", "web"), { recursive: true });
  assert.equal(readHeadSha(join(repo, "apps", "web")), "310a956");
});

test("readHeadSha: a packed ref, and a detached HEAD", () => {
  const repo = join(tmp, "packed");
  file(join(repo, ".git", "HEAD"), "ref: refs/heads/lane/x\n");
  file(join(repo, ".git", "packed-refs"), `# pack-refs with: peeled fully-peeled sorted\n${SHA_A} refs/heads/main\n${SHA_B} refs/heads/lane/x\n^${SHA_A}\n`);
  assert.equal(readHeadSha(repo), "4b1c2d3");
  file(join(repo, ".git", "HEAD"), `${SHA_A}\n`);
  assert.equal(readHeadSha(repo), "310a956");
});

test("readHeadSha: a worktree (.git is a file 'gitdir: ...', refs in the common dir)", () => {
  const main = join(tmp, "main");
  const wt = join(tmp, "wt");
  file(join(main, ".git", "packed-refs"), `${SHA_A} refs/heads/main\n`);
  file(join(main, ".git", "refs", "heads", "lane", "live"), `${SHA_B}\n`);
  const gd = join(main, ".git", "worktrees", "wt");
  file(join(gd, "HEAD"), "ref: refs/heads/lane/live\n");
  file(join(gd, "commondir"), "../..\n");
  file(join(wt, ".git"), `gitdir: ${gd}\n`);
  assert.equal(readHeadSha(wt), "4b1c2d3");
  file(join(wt, ".git"), "gitdir: ../main/.git/worktrees/wt\n");
  assert.equal(readHeadSha(wt), "4b1c2d3", "a relative gitdir");
});

test("readHeadSha: no repo, a broken HEAD or a missing ref = null", () => {
  const none = join(tmp, "none", "a");
  mkdirSync(none, { recursive: true });
  assert.equal(readHeadSha(none, join(tmp, "none")), null, "stops at the given top folder");
  const bad = join(tmp, "bad");
  file(join(bad, ".git", "HEAD"), "garbage\n");
  assert.equal(readHeadSha(bad), null);
  file(join(bad, ".git", "HEAD"), "ref: refs/heads/gone\n");
  assert.equal(readHeadSha(bad), null);
  file(join(bad, ".git", "HEAD"), "ref: ../../etc/passwd\n");
  assert.equal(readHeadSha(bad), null, "a ref outside refs/ is not read");
});
