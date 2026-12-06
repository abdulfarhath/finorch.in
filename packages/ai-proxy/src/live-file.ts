/**
 * CORE2-6 (D-live1, extends D-154): the one reader for runtime files the owner edits while the server runs: prompt
 * files (prompts/system/*.md) and the tool schemas they name (prompts/schemas/*.json). In dev (`NODE_ENV` not
 * `production`) each read checks the file's mtime and size and parses again when either changed, so an edit takes
 * effect on the next call without a restart. In production the first parsed value is kept.
 * TS code (engine, card templates in components/templates/catalog) still needs a restart: the build id and the
 * stale warning (lib/build-info.ts, BuildBadge) show that.
 */
import { readFileSync, statSync } from "node:fs";

const DEV = process.env.NODE_ENV !== "production";

interface Entry {
  stamp: string;
  value: unknown;
}

/**
 * Cache key = `key` + NUL + path (D-rev15): an explicit string, so a new parser lambda on each call still hits the
 * cache. Callers use one key per kind of parse ("prompt", "tool"); two kinds of parse of one file need two keys.
 */
const cache = new Map<string, Entry>();

const stampOf = (path: string) => {
  const s = statSync(path);
  return `${s.mtimeMs}:${s.size}`;
};

/**
 * Reads `path` as UTF-8 and returns `parse(text)`, cached under `key` + path. `watch` (default: dev) re-reads on an
 * mtime or size change. A parse error throws and caches nothing.
 */
export function readLive<T>(path: string, key: string, parse: (raw: string) => T, opts: { watch?: boolean } = {}): T {
  const watch = opts.watch ?? DEV;
  const k = `${key}\0${path}`;
  const hit = cache.get(k);
  if (hit && !watch) return hit.value as T;
  const stamp = stampOf(path);
  if (hit && hit.stamp === stamp) return hit.value as T;
  const value = parse(readFileSync(path, "utf8"));
  cache.set(k, { stamp, value });
  return value;
}
