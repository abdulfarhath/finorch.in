/**
 * CORE2-6 live state (D-live1): which FINORCH build runs. Client-safe (no node imports): the app's BuildBadge and the
 * extension side panel use it; the server side (git, start time) is apps/web/src/lib/build-info.ts.
 *
 * Build id = `<short sha>[+dirty]@<MMDD-HHMMSS UTC of the server start>`, e.g. `310a956+dirty@1206-143205`.
 * `nogit` when git is missing. The start time makes every server start a new id, so a restart of the same commit
 * (prompt or engine edit without a commit) still tells an open page that newer code runs.
 */
import { z } from "zod";

export const BUILD_ID_RE = /^([0-9a-f]{7,12}|nogit)(\+dirty)?@\d{4}-\d{6}$/;

const pad = (n: number) => String(n).padStart(2, "0");

export function formatBuildId(b: { sha: string | null; dirty: boolean; startedAt: Date }): string {
  const t = b.startedAt;
  const stamp = `${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}-${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}${pad(t.getUTCSeconds())}`;
  return `${b.sha ?? "nogit"}${b.dirty ? "+dirty" : ""}@${stamp}`;
}

/**
 * The GET /api/build body (apps/extension/CONTRACT.md "Build id"). `z.object`, not strict: a newer server may add
 * fields. `head_moved` is sent in dev only: the repo HEAD is no longer the commit the server started on, so the
 * engine code that runs is older than the code on disk (restart needed).
 */
export const zBuildInfo = z.object({
  id: z.string().regex(BUILD_ID_RE),
  sha: z.string().regex(/^[0-9a-f]{7,12}$/).nullable(),
  dirty: z.boolean(),
  started_at: z.iso.datetime(),
  /** MIN_EXTENSION_VERSION of the server (null = no minimum). */
  min_ext_version: z.string().max(40).nullable(),
  head_moved: z.boolean().optional(),
  /** A4: the wire protocol this server speaks (ext-build.ts PROTOCOL_VERSION). Absent from an older server. */
  protocol: z.int().optional(),
});
export type BuildInfo = z.infer<typeof zBuildInfo>;

/** The page (or panel) saw `seen` first; the server now says `now`. Unknown on either side = not stale. */
export const buildStale = (seen: string | null, now: string | null): boolean => seen !== null && now !== null && seen !== now;

// Chrome manifest versions: 1 to 4 dot-separated integers; missing parts count as 0.
const parts = (v: string) => (/^\d{1,9}(\.\d{1,9}){0,3}$/.test(v.trim()) ? v.trim().split(".").map(Number) : null);

/**
 * True when extension version `have` is below the server's minimum `min`. No minimum or a bad minimum = false
 * (display only; the server's own 426 check, lib/device.ts extensionTooOld, is the gate). A bad `have` = true.
 */
export function versionBelow(have: string, min: string | null): boolean {
  const want = min ? parts(min) : null;
  if (!want) return false;
  const got = parts(have);
  if (!got) return true;
  for (let i = 0; i < 4; i++) {
    const d = (got[i] ?? 0) - (want[i] ?? 0);
    if (d !== 0) return d < 0;
  }
  return false;
}
