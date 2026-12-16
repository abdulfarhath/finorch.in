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
import { paramsIn, type Landmark, type ListTarget, type RecipePage, type RecipeStep } from "@orchesh/shared";
import { looksLikeValue, textHash, type SnapEl, type Snapshot } from "@orchesh/snapshot";

/**
 * Text hashes a param's value can have (the run value, the recipe default, the profile value). `fold` (replay-lists A1):
 * the same test without case, with Unicode compatibility forms and punctuation folded (the caller holds the
 * case-free hashes it stored at write time: `run_values.bind_hash`). Hashes only, never a value.
 */
export type ParamHashes = ((param: string) => ReadonlySet<string> | undefined) & { fold?: (param: string, text: string) => boolean };

/**
 * Replay-lists A1: the spellings of a page text that a value can be compared with: as shown, NFKC, and with punctuation
 * read as spaces ("Jo-Tum", "JO TUM!" -> "jo tum"). Case and space runs are folded by the case-free hash itself.
 */
export function foldForms(text: string): string[] {
  const nfkc = text.normalize("NFKC");
  const bare = nfkc.replace(/[\p{P}\p{S}]+/gu, " ").replace(/\s+/g, " ").trim();
  return [...new Set([text, nfkc, bare].filter((t) => t.trim() !== ""))];
}

/** A folded match starts and ends on a letter or digit: it never swallows the page's own marks ("HUSNA |"). */
const WORD_EDGES = /^[\p{L}\p{N}](?:.*[\p{L}\p{N}])?$/su;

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
    if (!set?.size && !hashes.fold) return false;
    for (let k = rest.length; k >= 1; k--) {
      const span = rest.slice(0, k);
      if ((set?.has(textHash(span)) || (WORD_EDGES.test(span) && !!hashes.fold?.(p[1]!, span))) && walk(i + 1, rest.slice(k))) return true;
    }
    return false;
  };
  return walk(0, squash(label));
}

export type StrictMatch = { el: SnapEl; match: "exact" } | { el?: undefined; failure: "no_match" | "ambiguous"; detail: string };

/**
 * Replay-lists A2: the element a list target names on this page: item `n` of list `key`, the `k`-th element of the
 * role in that item. The item places come from the snapshot (items of the learned item's shape only, so an ad slot of
 * another markup is never counted, as the learning run never counted it).
 */
export function listMatch(t: { role: string; list?: ListTarget }, snap: Snapshot): SnapEl | undefined {
  if (!t.list) return undefined;
  const inItem = snap.els.filter((e) => !e.secret && e.role === t.role && e.list === t.list!.key && e.item === t.list!.n);
  return inItem[t.list.k ?? 0];
}

/**
 * Replay-lists A2: the list target of a clicked element, or undefined when it is no item of a RESULT list: the element
 * sits in a repeated sibling list and at least one other item of that list holds an element of the same role (rows of
 * links, cards, table rows). A lone button in a form's field wrappers is no result list.
 */
export function listTargetOf(snap: Snapshot, el: Pick<SnapEl, "id" | "role" | "list" | "item"> | undefined): ListTarget | undefined {
  if (!el || el.list === undefined || el.item === undefined) return undefined;
  const same = snap.els.filter((e) => !e.secret && e.role === el.role && e.list === el.list);
  if (new Set(same.map((e) => e.item)).size < 2) return undefined;
  const k = same.filter((e) => e.item === el.item).findIndex((e) => e.id === el.id);
  if (k < 0) return undefined;
  return { key: el.list, n: el.item, ...(k > 0 ? { k } : {}) };
}

/** A name that is one `{param}` and nothing else. */
const LONE_PARAM = /^\{[a-z][a-z0-9_]{0,39}\}$/;
/** A made label ("link 2", "#key"): no name to match by. */
const MADE_NAME = /^(#|(textbox|combobox|checkbox|radio|file|button|tab|link) \d+$)/;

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
  // `#<key>` (step-saver labelsOf, D-116): an element saved with no label of its own, by its stable site-written id (a
  // draggable column, live run 4). Case-sensitive, like the attribute; one element of that role, never the first of two.
  if (t.name === undefined && name.startsWith("#")) {
    const keyed = snap.els.filter((e) => !e.secret && e.role === t.role && e.key === name.slice(1));
    if (keyed.length === 1) return { el: keyed[0]!, match: "exact" };
    if (keyed.length > 1) return { failure: "ambiguous", detail: `${keyed.length} elements are a ${t.role} with id "${name.slice(1)}"` };
  }
  // Replay-lists A2: a list step with no name of its own is found by its place in the list only.
  const byName = !(t.list && t.name === undefined && MADE_NAME.test(name.trim()));
  // Replay-lists A1: case-free only inside a longer name (a result title). A target whose WHOLE name is the value (a chat
  // row, a contact, a company) is the identity of who or what the step acts on: it must read exactly as the value.
  const exact: ParamHashes = (p) => hashes(p);
  const by = LONE_PARAM.test(squash(name)) ? exact : hashes;
  const hits = byName ? snap.els.filter((e) => !e.secret && e.role === t.role && nameMatches(name, e.label, by)) : [];
  if (hits.length === 1) return { el: hits[0]!, match: "exact" };
  // Replay-lists A2: no element reads as the name (a new value's titles need not hold it): the item at the learned place
  // is the step's target (the first result stays the first result). Two or more read as the name: the place decides only
  // when it is one of them; else the miss stays "ambiguous" (RC-6: never an item the name does not fit).
  const atPlace = listMatch(t, snap);
  if (atPlace && (hits.length === 0 || hits.includes(atPlace))) return { el: atPlace, match: "exact" };
  if (hits.length > 1) return { failure: "ambiguous", detail: `${hits.length} elements are a ${t.role} named "${name}"` };
  for (const alts of step.selectors ?? []) {
    for (const sel of alts) {
      const m = /^(aria|text)\/(.+)$/.exec(sel);
      if (!m) continue;
      const found = snap.els.filter((e) => !e.secret && (m[1] === "text" || CLICKABLE.has(e.role)) && nameMatches(m[2]!, e.label, LONE_PARAM.test(squash(m[2]!)) ? exact : hashes));
      if (found.length === 1) return { el: found[0]!, match: "exact" };
      if (found.length > 1) return { failure: "ambiguous", detail: `${found.length} elements match ${m[1]}/"${m[2]}"` };
    }
  }
  return { failure: "no_match", detail: t.list && !byName ? `no item ${t.list.n + 1} in the list` : `no ${t.role} named "${name}"` };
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

/** Ids of the recipe pages the snapshot is (a page can fit two: a chat app's list stays beside an open chat). */
export function pagesOf(pages: Readonly<Record<string, RecipePage>>, host: string | undefined, snap: Snapshot): Set<string> {
  return new Set(Object.entries(pages).filter(([, p]) => pageMatches(p, host, snap)).map(([id]) => id));
}

// ── Learning: templates and landmarks (RC-3, RC-5, RC-10) ─────────────────────────────────────────────────

/**
 * What a text hash is to the run: a value name of this run ("session.contact"), another value, or nothing. `fold`
 * (replay-lists A1): the tag of a TEXT compared without case, Unicode form or punctuation (the caller's case-free hashes).
 */
export type TagOf = ((hash: string) => string | undefined) & { fold?: (text: string) => string | undefined };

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
        const tag = tagOf(textHash(span)) ?? (WORD_EDGES.test(span) ? tagOf.fold?.(span) : undefined);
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
