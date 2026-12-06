/**
 * Recipe v2 = file format 4 (SPEC-5 §5.2, CORE2-3): the pure, value-blind parts shared by learning and replay.
 *
 * - Templates (RC-2, RC-3): a label or intent that holds a run value is saved with `{param}` in its place
 *   (`templateOf`), and matched back on a page by text hash (`nameMatches`): code never needs the value itself here,
 *   only the hashes the run already stores (run_values.text_hash), so nothing is decrypted and nothing reaches a model.
 * - Strict targets (RC-6, Playwright's strict locators): role + filled name; zero or more than one match is a miss,
 *   never "the first of many". `selectors` are ordered fallbacks under the same rule.
 * - Page identity (RC-5): URL pattern + a partial match of the page's 2-3 landmarks; the full label hash is not used.
 * - Cache key (RC-7): hash(intent template, page id, param names). Values are never in the key.
 */
import { paramsIn, type Landmark, type RecipePage, type RecipeStep } from "@orchesh/shared";
import { looksLikeValue, textHash, type SnapEl, type Snapshot } from "@orchesh/snapshot";

/** Text hashes a param's value can have (the run value, the recipe default, the profile value). */
export type ParamHashes = (param: string) => ReadonlySet<string> | undefined;

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const lower = (s: string) => squash(s).toLowerCase();

/**
 * Does `label` read as `template`, each `{param}` span being that param's value (compared by text hash)? Literal
 * parts compare without case and with spaces collapsed. A template with no param is a plain exact name.
 */
export function nameMatches(template: string, label: string | undefined, hashes: ParamHashes): boolean {
  if (label === undefined) return false;
  const parts = squash(template).split(/(\{[a-z][a-z0-9_]{0,39}\})/).filter((p) => p !== "");
  const walk = (i: number, rest: string): boolean => {
    if (i === parts.length) return rest.trim() === "";
    const part = parts[i]!;
    const p = /^\{([a-z][a-z0-9_]{0,39})\}$/.exec(part);
    if (!p) {
      const lit = part.toLowerCase();
      const head = rest.slice(0, lit.length);
      return head.toLowerCase() === lit && walk(i + 1, rest.slice(lit.length));
    }
    const set = hashes(p[1]!);
    if (!set?.size) return false;
    for (let k = rest.length; k >= 1; k--) {
      if (set.has(textHash(rest.slice(0, k))) && walk(i + 1, rest.slice(k))) return true;
    }
    return false;
  };
  return walk(0, squash(label));
}

export type StrictMatch = { el: SnapEl; match: "exact" } | { el?: undefined; failure: "no_match" | "ambiguous"; detail: string };

const CLICKABLE = new Set<string>(["textbox", "combobox", "checkbox", "radio", "file", "button", "tab", "link"]);

/** True when a landmark (role + literal name) is on the page. */
export const hasLandmark = (s: Snapshot, l: Landmark) =>
  s.els.some((e) => !e.secret && e.role === l.role && e.label !== undefined && lower(e.label) === lower(l.name));

/**
 * The step's one target on the page (RC-6): role + name (`target.name`, else the first label) filled from the run's
 * values by hash. `within` is checked as "that landmark is on the page" (the value-blind snapshot has no container
 * tree). Zero or two-plus matches: the Recorder-style `selectors` are tried in order ("aria/<name>": a control of any
 * role with that name; "text/<text>": any element with that text), each under the same strict rule. Still none or
 * several: a miss (`no_match` / `ambiguous`), never the first one.
 */
// shortcut: `within` is checked as "that landmark is on the page", not "the target sits inside it" (the value-blind snapshot is a flat list) — upgrade: a container path per element in the snapshot (role + name of its landmark ancestors)
export function strictMatch(step: RecipeStep, snap: Snapshot, hashes: ParamHashes): StrictMatch {
  const t = step.target;
  if (!t) return { failure: "no_match", detail: "step has no target" };
  if (t.within && !hasLandmark(snap, t.within)) return { failure: "no_match", detail: `"${t.within.name}" is not on the page` };
  const name = t.name ?? t.label[0]!;
  const hits = snap.els.filter((e) => !e.secret && e.role === t.role && nameMatches(name, e.label, hashes));
  if (hits.length === 1) return { el: hits[0]!, match: "exact" };
  if (hits.length > 1) return { failure: "ambiguous", detail: `${hits.length} elements are a ${t.role} named "${name}"` };
  for (const alts of step.selectors ?? []) {
    for (const sel of alts) {
      const m = /^(aria|text)\/(.+)$/.exec(sel);
      if (!m) continue;
      const found = snap.els.filter((e) => !e.secret && (m[1] === "text" || CLICKABLE.has(e.role)) && nameMatches(m[2]!, e.label, hashes));
      if (found.length === 1) return { el: found[0]!, match: "exact" };
      if (found.length > 1) return { failure: "ambiguous", detail: `${found.length} elements match ${m[1]}/"${m[2]}"` };
    }
  }
  return { failure: "no_match", detail: `no ${t.role} named "${name}"` };
}

// ── Page identity (RC-5) ───────────────────────────────────────────────────────────────────────────────────

/** The page pattern of a host + snapshot url_path (`:id` segments as the snapshot writes them). */
export const pagePattern = (host: string, urlPath: string) => `https://${host.toLowerCase()}${urlPath.startsWith("/") ? urlPath : `/${urlPath}`}`;

// shortcut: page URL patterns are matched by a small segment matcher (`:id` / `*`), not URLPattern with named groups (Node 22 has no URLPattern) — upgrade: URLPattern (Node 24 / urlpattern-polyfill) and named groups in `url_pattern`
/**
 * Does `host` + `urlPath` fit the pattern? Host exact (no case); path segment by segment, where `:id` and `*` match
 * any one segment and a trailing `*` any rest. The query never takes part (the snapshot path has none).
 */
export function urlMatches(pattern: string, host: string, urlPath: string): boolean {
  const m = /^https?:\/\/([^/]+)(\/.*)?$/.exec(pattern);
  if (!m || m[1]!.toLowerCase() !== host.toLowerCase()) return false;
  const want = (m[2] ?? "/").replace(/#.*$/, "").split("/");
  const got = (urlPath || "/").replace(/#.*$/, "").split("/");
  for (let i = 0; i < want.length; i++) {
    const w = want[i]!;
    if (w === "*" && i === want.length - 1) return true;
    if (i >= got.length) return w === "" && i === want.length - 1;
    if (w !== got[i] && w !== ":id" && w !== "*") return false;
  }
  return got.length === want.length || (got.length === want.length + 1 && got.at(-1) === "");
}

/** The page is this recipe page: its URL fits and at least half of its landmarks (rounded up) are on it. */
export function pageMatches(page: RecipePage, host: string | undefined, snap: Snapshot): boolean {
  if (host === undefined || !urlMatches(page.url_pattern, host, snap.url_path)) return false;
  const n = page.landmarks.length;
  return page.landmarks.filter((l) => hasLandmark(snap, l)).length >= Math.ceil(n / 2);
}

/** Ids of the recipe pages the snapshot is (a page can fit two: WhatsApp's list stays beside an open chat). */
export function pagesOf(pages: Readonly<Record<string, RecipePage>>, host: string | undefined, snap: Snapshot): Set<string> {
  return new Set(Object.entries(pages).filter(([, p]) => pageMatches(p, host, snap)).map(([id]) => id));
}

// ── Learning: templates and landmarks (RC-3, RC-5, RC-10) ─────────────────────────────────────────────────

/** What a text hash is to the run: a value name of this run ("session.contact"), another value, or nothing. */
export type TagOf = (hash: string) => string | undefined;

const START = /[\s(["'“‘/-]/;
const END = /[\s)\]"'”’,.!?:;/-]/;

/**
 * `text` with every span that is a run value (by text hash, word boundaries) replaced by `{param}` (the value name
 * without "session."). `blocked`: a span is a value that is not one of this run's names (another order's value, a
 * profile value under another name): the text must not be saved at all (R2). Longest span first, left to right.
 */
export function templateOf(text: string, tagOf: TagOf): { text: string; params: string[]; blocked: boolean } {
  const s = text;
  const params: string[] = [];
  let out = "";
  let blocked = false;
  let i = 0;
  while (i < s.length) {
    const atStart = i === 0 || START.test(s[i - 1]!);
    let hit: { end: number; tag: string } | undefined;
    if (atStart && !/\s/.test(s[i]!)) {
      for (let j = s.length; j > i; j--) {
        if (j < s.length && !END.test(s[j]!)) continue;
        const span = s.slice(i, j);
        if (!span.trim() || span !== span.trimEnd()) continue;
        const tag = tagOf(textHash(span));
        if (tag) { hit = { end: j, tag }; break; }
      }
    }
    if (!hit) { out += s[i]; i++; continue; }
    const m = /^session\.([a-z][a-z0-9_]{0,39})$/.exec(hit.tag);
    if (m) {
      out += `{${m[1]}}`;
      if (!params.includes(m[1]!)) params.push(m[1]!);
    } else blocked = true;
    i = hit.end;
  }
  return { text: out, params, blocked };
}

const LANDMARK_ROLES: readonly string[] = ["textbox", "combobox", "tab", "heading", "button", "link"];
const MADE = /^(#|(textbox|combobox|checkbox|radio|file|button|tab|link) \d+$)/;

/**
 * Up to 3 landmarks of a page (RC-5): labelled, stable controls first (search boxes, fields), then tabs, headings,
 * buttons, links. Never a list row (user content), a secret field, a made-up label, a label that holds a value or
 * looks like one, or a long text.
 */
export function landmarksOf(snap: Snapshot, tagOf: TagOf, max = 3): Landmark[] {
  const out: Landmark[] = [];
  for (const role of LANDMARK_ROLES) {
    for (const e of snap.els) {
      if (out.length >= max) return out;
      if (e.role !== role || e.secret || e.row || e.icon || !e.label) continue;
      const name = squash(e.label);
      if (!name || name.length > 60 || MADE.test(name) || looksLikeValue(name) || /[{}]/.test(name)) continue;
      const t = templateOf(name, tagOf);
      if (t.params.length || t.blocked) continue;
      if (out.some((l) => l.role === role && lower(l.name) === lower(name))) continue;
      out.push({ role, name: name.slice(0, 120) });
    }
  }
  return out;
}

/** RC-7: a step's cache key = hash(intent template, page id, param names). No value, no step position. */
export function stepCacheKey(step: Pick<RecipeStep, "intent" | "page" | "target" | "selectors">): string {
  const names = [...new Set([step.intent, step.target?.name, ...(step.target?.label ?? []), ...(step.selectors ?? []).flat()].flatMap((t) => paramsIn(t)))].sort();
  return textHash([step.intent, step.page, names.join(",")].join("\n"));
}

/** True when the step's target names a param: a per-value target, so no fingerprint is cached for it (R2). */
export const targetHasParam = (step: Pick<RecipeStep, "target">) =>
  paramsIn(step.target?.name).length > 0 || (step.target?.label ?? []).some((l) => paramsIn(l).length > 0);
