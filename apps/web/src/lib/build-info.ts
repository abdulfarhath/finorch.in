/**
 * CORE2-6 live state (D-live1): which code this server runs. Computed ONCE at server start (server.ts calls
 * getBuild()) and kept on globalThis, because server.ts (tsx) and the Next route bundles load this file as separate
 * module copies. Id format and the response schema: @orchesh/shared build-info.ts.
 *
 * Prompt and schema files reload without a restart (ai-proxy readLive); TS code does not. In dev, /api/build also
 * says whether the repo HEAD moved since the start (`head_moved`): then the engine that runs is older than the code.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { type BuildInfo, formatBuildId, PROTOCOL_VERSION } from "@orchesh/shared";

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

const readText = (p: string) => {
  try {
    return readFileSync(p, "utf8").trim();
  } catch {
    return null;
  }
};

/**
 * D-rev15: the HEAD commit (short) read from the .git files, no git process (this runs on the /api/build request
 * path). Walks up from `from` (to `top` at most) to the first `.git`; a worktree's `.git` is a file "gitdir: <dir>"
 * whose `commondir` holds the shared refs. HEAD is a sha (detached) or "ref: refs/..."; the ref is a loose file in
 * the git dir or the common dir, or a line in `packed-refs`. Anything missing or odd = null.
 */
export function readHeadSha(from: string, top?: string): string | null {
  let gitDir: string | null = null;
  for (let d = resolve(from); ; ) {
    const g = join(d, ".git");
    if (existsSync(g)) {
      if (statSync(g).isDirectory()) gitDir = g;
      else {
        const m = /^gitdir:\s*(.+)$/m.exec(readText(g) ?? "");
        if (m) gitDir = isAbsolute(m[1]!) ? m[1]! : resolve(d, m[1]!);
      }
      break;
    }
    const up = dirname(d);
    if (up === d || (top !== undefined && d === resolve(top))) break;
    d = up;
  }
  if (!gitDir) return null;
  const commonRel = readText(join(gitDir, "commondir"));
  const common = commonRel ? resolve(gitDir, commonRel) : gitDir;
  const head = readText(join(gitDir, "HEAD"));
  if (!head) return null;
  if (/^[0-9a-f]{40}$/.test(head)) return head.slice(0, 7);
  const ref = /^ref:\s*(refs\/[\w./-]+)$/.exec(head)?.[1];
  if (!ref || ref.split("/").includes("..")) return null;
  for (const dir of [gitDir, common]) {
    const loose = readText(join(dir, ref));
    if (loose && /^[0-9a-f]{40}$/.test(loose)) return loose.slice(0, 7);
  }
  for (const line of (readText(join(common, "packed-refs")) ?? "").split("\n")) {
    const [sha, name] = line.split(" ");
    if (name === ref && sha && /^[0-9a-f]{40}$/.test(sha)) return sha.slice(0, 7);
  }
  return null;
}

/**
 * The real git. The sha is read from the files; the dirty flag runs `git status` ONCE, at server start (getBuild
 * from server.ts), never per request. Tracked files only: a new untracked file is not running code until imported.
 */
export const realGit: Git = {
  sha: () => readHeadSha(process.cwd()),
  dirty: () =>
    execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], {
      encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"],
    }).trim() !== "",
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
  } catch {
    sha = null;
  }
  try {
    // No git binary (a copied tree): the sha from the files stays; dirty unknown = false.
    dirty = sha !== null && git !== null && git.dirty();
  } catch {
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
/** Current HEAD (short), read from the .git files, cached 10 s. Dev only. */
export function currentHead(now = Date.now()): string | null {
  if (headCache && now - headCache.at < 10_000) return headCache.head;
  const head = short(readHeadSha(process.cwd()));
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
    protocol: PROTOCOL_VERSION,
  };
  if (o.dev) body.head_moved = b.sha !== null && o.head !== null && o.head !== b.sha;
  return body;
}
