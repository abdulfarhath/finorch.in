/**
 * D-core3-b5: direct search URLs filled by code. A site's search address is DATA (SEARCH_TEMPLATES, one row per host),
 * for example `https://www.youtube.com/results?search_query={session.q}`. The tag in it is a slot: code fills it with
 * the URL-encoded real value of the session tag the explorer named in its TYPE (R2: the AI names the tag, never the
 * value). The filled address leaves in memory only, in the `do` frame: it is never logged, saved or sent to the AI;
 * only the template and the tag name are.
 *
 * Pure parts only (checked here, tested in search-template.test.ts). The act is wired in the training loop.
 */
import { sameSite } from "@orchesh/shared";

export interface SearchTemplate { host: string; url: string }

/** Real sites. Tests and benches pass their own rows (`extra`) for their test hosts. */
export const SEARCH_TEMPLATES: readonly SearchTemplate[] = [
  { host: "www.youtube.com", url: "https://www.youtube.com/results?search_query={session.q}" },
  { host: "www.google.com", url: "https://www.google.com/search?q={session.q}" },
  { host: "www.amazon.in", url: "https://www.amazon.in/s?k={session.q}" },
];

/** The most the extension takes for an OPEN url (zRunAct.url); longer: code types the search instead. */
export const MAX_URL = 500;
const SLOT = /\{session\.[a-z][a-z0-9_]{0,39}\}/g;

/** Bench / test seam (like setModelTransport): extra rows for test hosts. Real sites live in SEARCH_TEMPLATES. */
let seam: readonly SearchTemplate[] = [];
export function setSearchTemplates(rows: readonly SearchTemplate[]): void { seam = rows; }

/**
 * The template for `host` (the host the run's tab is on), or why there is none. A row is used only for its own host (or
 * the same site with or without "www."). Refused: not https, no or several slots, the slot not in a query value of the
 * template's own path, user:password in it, or an address on another host than the row's own host (no open redirect).
 * "Same site" is the one shared rule (@orchesh/shared sameSite), the same the extension's allow-list check uses.
 */
export function searchTemplateFor(host: string, extra: readonly SearchTemplate[] = seam): { ok: true; template: string; host: string } | { ok: false; why: "none" | "refused" } {
  const row = [...extra, ...SEARCH_TEMPLATES].find((r) => sameSite(r.host, host));
  if (!row) return { ok: false, why: "none" };
  const slots = row.url.match(SLOT) ?? [];
  const q = row.url.indexOf("?");
  let u: URL;
  try { u = new URL(row.url.replace(SLOT, "x")); } catch { return { ok: false, why: "refused" }; }
  const inQuery = q >= 0 && row.url.indexOf("{session.") > q && !row.url.includes("#");
  if (u.protocol !== "https:" || u.username || u.password || u.host !== row.host || slots.length !== 1 || !inQuery) return { ok: false, why: "refused" };
  return { ok: true, template: row.url, host: row.host };
}

/** The address with the value in the slot, URL-encoded. Only the caller's frame may hold it (never log or save it). */
export function fillTemplate(template: string, value: string): string {
  return template.replace(SLOT, () => encodeURIComponent(value));
}

/** fillTemplate, then the filled address is checked again: still https and still the template's own host, else undefined. */
export function fillChecked(template: string, host: string, value: string): string | undefined {
  const url = fillTemplate(template, value);
  try {
    const u = new URL(url);
    return url.length <= MAX_URL && u.protocol === "https:" && u.host === host && !u.username && !u.password ? url : undefined;
  } catch { return undefined; }
}
