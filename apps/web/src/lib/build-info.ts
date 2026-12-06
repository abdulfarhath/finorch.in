/**
 * CORE2-6 live state (D-live1): which code this server runs. Computed ONCE at server start (server.ts calls
 * getBuild()) and kept on globalThis, because server.ts (tsx) and the Next route bundles load this file as separate
 * module copies. Id format and the response schema: @orchesh/shared build-info.ts.
 *
 * Prompt and schema files reload without a restart (ai-proxy readLive); TS code does not. In dev, /api/build also
 * says whether the repo HEAD moved since the start (`head_moved`): then the engine that runs is older than the code.
 */
import { execFileSync } from "node:child_process";
import { type BuildInfo, formatBuildId } from "@orchesh/shared";

export interface Git {
  sha(): string | null;
  dirty(): boolean;
}

export interface Build {
  id: string;
  sha: string | null;
  dirty: boolean;
  startedAt: string;
}

const run = (args: string[]) =>
  execFileSync("git", args, { encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] }).trim();

/** The real git, run in the working directory (git finds the repo above apps/web). */
export const realGit: Git = {
  sha: () => run(["rev-parse", "--short=7", "HEAD"]) || null,
  // Tracked files only: a new untracked file is not running code until something imports it.
  dirty: () => run(["status", "--porcelain", "--untracked-files=no"]) !== "",
};

const SHA = /^[0-9a-f]{7,40}$/;
const short = (s: string | null | undefined) => {
  const v = s?.trim().toLowerCase();
  return v && SHA.test(v) ? v.slice(0, 7) : null;
};

/** Pure (git and env passed in) for tests. A missing or failing git gives `nogit` (or FINORCH_GIT_SHA, set by a build). */
export function computeBuild(git: Git | null, now: Date, env: Record<string, string | undefined> = process.env): Build {
  let sha: string | null = null;
  let dirty = false;
  try {
    sha = short(git?.sha());
    dirty = sha !== null && git !== null && git.dirty();
  } catch {
    sha = null;
    dirty = false;
  }
  sha ??= short(env.FINORCH_GIT_SHA);
  return { id: formatBuildId({ sha, dirty, startedAt: now }), sha, dirty, startedAt: now.toISOString() };
}

const KEY = Symbol.for("finorch.build");
type Holder = { [KEY]?: Build };

/** The build of this server process (first call computes it; server.ts calls this at start). */
export function getBuild(): Build {
  const g = globalThis as Holder;
  return (g[KEY] ??= computeBuild(realGit, new Date()));
}

let headCache: { at: number; head: string | null } | undefined;
/** Current HEAD (short), cached 10 s so a poll from many tabs runs git at most once per 10 s. Dev only. */
export function currentHead(now = Date.now()): string | null {
  if (headCache && now - headCache.at < 10_000) return headCache.head;
  let head: string | null;
  try {
    head = short(realGit.sha());
  } catch {
    head = null;
  }
  headCache = { at: now, head };
  return head;
}

/** The GET /api/build body (zBuildInfo). `head_moved` only in dev; unknown HEAD = not moved. */
export function buildBody(b: Build, o: { dev: boolean; head: string | null; minExt: string | undefined }): BuildInfo {
  const body: BuildInfo = {
    id: b.id,
    sha: b.sha,
    dirty: b.dirty,
    started_at: b.startedAt,
    min_ext_version: o.minExt?.trim() || null,
  };
  if (o.dev) body.head_moved = b.sha !== null && o.head !== null && o.head !== b.sha;
  return body;
}
