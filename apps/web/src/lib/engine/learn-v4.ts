/**
 * CORE2-3 (SPEC-5 §5.2): the learning side of recipe v2 = file format 4. Pure, except `tagsOfRun` (one read).
 *
 * | rule  | here |
 * | RC-3  | `normaliseSteps`: a saved label or intent that is a run value, or holds one, becomes `{param}` (by text hash, |
 * |       | value-blind); a label that holds another order's value is dropped. Runs before the tidy call, so no model sees it. |
 * | RC-4  | `startOf`: the recipe's start page; the learning run reloads it once before its first act (training.ts). |
 * | RC-5  | `pageSeen` per page signature while learning; `toFormat4` turns signatures into page ids (URL pattern + 2-3 |
 * |       | landmarks) and the exact `next_page` into a `post.page` id. |
 * | RC-1  | `toFormat4`: `params` from the value names the steps type and the `{param}`s their templates name. |
 * | RC-6  | `toFormat4`: `target.name` (strict name) and Recorder-style `selectors` for a click on a param. |
 * | RC-10 | nothing here holds a value: hashes in, templates and names out. |
 */
import { foldForms, landmarksOf, pagePattern, templateOf, type Post, type TagOf } from "@orchesh/resolver";
import {
  isSecretName, paramsIn, validatorOfName, type Landmark, type Recipe, type RecipePage, type RecipeParam, type RecipeStep, type StepKind, type Trace, type TraceEvent,
} from "@orchesh/shared";
import { textHash, type SnapEl, type Snapshot } from "@orchesh/snapshot";
import { bindHash, eq, profileValues, sessionNameOf, type Tx } from "@orchesh/db";
import { sessionValueTags } from "./explorer";

/** What a page signature looked like while learning: its URL pattern and landmark candidates (re-checked at the end). */
export type PageSeen = { url_pattern: string; landmarks: Landmark[] };

/** Landmark candidates kept per page while learning; the end keeps the first 3 that hold no value. */
const CANDIDATES = 6;
/** Pages remembered per learning run. */
export const PAGES_MAX = 40;

/**
 * Replay-lists A1: the tag of a text compared without case, Unicode form or punctuation: the case-free hashes the run
 * stored at write time (`bind_hash` with the user's salt; the R2 backstop's starts-with map). Hashes only.
 */
// shortcut: the value side of the case-free match is the stored bind_hash (lower case, one space): a value typed with punctuation ("jo-tum") does not match a title without it — upgrade: a folded hash (NFKC, no punctuation) stored at write time next to bind_hash
export function foldTagOf(prefix: { salt: string; hashes: ReadonlyMap<string, string> }): (text: string) => string | undefined {
  return (text) => {
    for (const f of foldForms(text)) {
      const tag = prefix.hashes.get(bindHash(prefix.salt, f));
      if (tag) return tag;
    }
    return undefined;
  };
}

/**
 * textHash -> tag of every value the run can see (its own names, the profile's, "a value of an earlier order"); `fold`:
 * the same without case / punctuation (replay-lists A1: "jo tum mere ho" inside "JO TUM MERE HO (Official)").
 */
export async function tagsOfRun(tx: Tx, runId: string): Promise<TagOf> {
  const { exact, prefix } = await sessionValueTags(tx, runId);
  const tagOf: TagOf = (h) => exact.get(h);
  tagOf.fold = foldTagOf(prefix);
  return tagOf;
}

/**
 * textHash -> tag of the user's profile values (`session.<name>`), for a save with no run values (a Teach session:
 * a recording has no run, CORE2-1). Hashes only.
 */
export async function tagsOfProfile(tx: Tx, userId: string): Promise<TagOf> {
  const rows = await tx.select({ name: profileValues.name, h: profileValues.textHash }).from(profileValues).where(eq(profileValues.userId, userId));
  const m = new Map<string, string>();
  for (const r of rows) if (r.h && !m.has(r.h)) m.set(r.h, sessionNameOf(r.name));
  return (h) => m.get(h);
}

export function pageSeen(host: string, snap: Snapshot, tagOf: TagOf): PageSeen {
  return { url_pattern: pagePattern(host, snap.url_path), landmarks: landmarksOf(snap, tagOf, CANDIDATES) };
}

const MADE = (role: string, l: string) => l.startsWith("#") || new RegExp(`^${role} \\d+$`).test(l.trim());

/**
 * RC-3: the label of an element the run acted on, as saved: a value becomes `{param}`, a label holding another
 * value is dropped (undefined: the step saver then keeps a key or a position).
 */
export function savedLabel(label: string | undefined, tagOf: TagOf): string | undefined {
  if (label === undefined) return undefined;
  const t = templateOf(label, tagOf);
  return t.blocked ? undefined : t.text;
}

/** RC-10 on a step's postcondition (CORE2-4 `post`): every text in it becomes a template; a blocked text is dropped. */
function normalisePost(post: NonNullable<RecipeStep["post"]>, tagOf: TagOf): NonNullable<RecipeStep["post"]> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(post as Record<string, unknown>)) {
    if (k === "checks") continue; // the long form is rebuilt from the short one (`checksOf`)
    if (typeof v === "string") {
      if (k === "kind" || k === "page" || k === "url") { out[k] = v; continue; }
      const t = savedLabel(v, tagOf);
      if (t !== undefined) out[k] = t;
    } else if (v && typeof v === "object" && !Array.isArray(v) && "role" in v) {
      const c = v as { role: string; name?: string };
      const name = c.name === undefined ? undefined : savedLabel(c.name, tagOf);
      out[k] = { role: c.role, ...(name !== undefined ? { name } : {}) };
    } else out[k] = v;
  }
  return out as NonNullable<RecipeStep["post"]>;
}

/** RC-3 / RC-10 on saved steps: labels and intents with values become templates; blocked texts are dropped. */
export function normaliseSteps(steps: readonly RecipeStep[], tagOf: TagOf): RecipeStep[] {
  return steps.map((s) => {
    const it = templateOf(s.intent, tagOf);
    const intent = it.blocked ? `${(s.op ?? s.gate ?? "step").toLowerCase()} ${s.target?.role ?? ""}`.trim() : it.text;
    const post = s.post ? { post: normalisePost(s.post, tagOf) } : {};
    if (!s.target) return { ...s, intent, ...post };
    const labels = s.target.label.map((l) => (MADE(s.target!.role, l) ? l : savedLabel(l, tagOf))).filter((l): l is string => !!l);
    const name = s.target.name === undefined ? undefined : savedLabel(s.target.name, tagOf);
    const target = { ...s.target, label: labels.length ? labels : [`${s.target.role} 1`], ...(name !== undefined ? { name } : {}) };
    if (s.target.name !== undefined && name === undefined) delete (target as { name?: string }).name;
    return { ...s, intent, target, ...post };
  });
}

const LONE_PARAM = /^\{[a-z][a-z0-9_]{0,39}\}$/;

/**
 * Replay-lists A2: what a click on a list item keeps. The list position is kept only for a VALUE-DEPENDENT list (an
 * earlier step typed or chose a value of the order, or the item's name holds one) and never when the item's whole name
 * is the value (a chat row named `{contact}`: that row is the target, never "the first row"). Kept with a name that
 * holds a param: the name first, the place second. Kept with a literal name (the learned order's result title): the
 * place alone (`<role> <n>`, no name): a title of the old order's results is not saved.
 */
// shortcut: "value-dependent" = an earlier step typed a value into a search box, or the item's name holds one; a click on a filter chip of a results page after a search is then saved by its place too — upgrade: the item's list must be one the search changed (its items new since the search step's page)
function listTarget(t: NonNullable<RecipeStep["target"]>, s: RecipeStep, before: readonly RecipeStep[], after: readonly RecipeStep[], tagOf: TagOf): NonNullable<RecipeStep["target"]> {
  const { list, ...rest } = t;
  if (!list) return t;
  const name = t.name ?? t.label[0] ?? "";
  if (!listPlaceAllowed(s, name, list.key, before, after, tagOf)) return rest;
  if (paramsIn(name).length) return { ...rest, name, list };
  const { name: _old, within, ...bare } = rest;
  return { ...bare, label: [`${t.role} ${list.n + 1}`], ...(within ? { within } : {}), list };
}

/**
 * Replay-lists A2/A3 (review fixes): may a click on a list item be saved by its place? Only on a RESULT list of the
 * order's own search: an earlier step typed a non-secret value into a search box (a login name or any other field does
 * not make a portal menu "value-dependent"), or the item's name holds a value; never when the item's whole name is the
 * value; never when a later step sends or submits (the item is then a recipient or the thing submitted: a wrong place
 * must not reach a Send); never when the list's markup key holds a value of the run (R2).
 */
export function listPlaceAllowed(s: RecipeStep, name: string, key: string, before: readonly RecipeStep[], after: readonly RecipeStep[], tagOf?: TagOf): boolean {
  if (s.gate || s.op !== "CLICK" || LONE_PARAM.test(name.trim())) return false;
  const searched = before.some((b) => b.op === "TYPE" && !!b.value && b.value.startsWith("session.") && !isSecretName(b.value)
    && (b.submit === true || b.kind === "search" || isSearchBox(b.target?.role ?? "", b.target?.name ?? b.target?.label[0])));
  if (!searched && !paramsIn(name).length) return false;
  if (after.some((a) => a.gate === "SUBMIT" || a.kind === "send" || a.kind === "submit")) return false;
  if (tagOf) { const k = templateOf(key, tagOf); if (k.params.length || k.blocked) return false; }
  return true;
}

/** The recipe's start (RC-4): the learning run's start page, reloaded in the same tab before every run. */
export function startOf(startUrl: string | undefined, host: string | undefined): Recipe["start"] | undefined {
  const url = startUrl && URL.canParse(startUrl) ? startUrl : host ? `https://${host}/` : undefined;
  if (!url) return undefined;
  const u = new URL(url);
  return { url, url_pattern: `${u.protocol}//${u.host.toLowerCase()}/*`, reset: "reload" };
}

export const isSearchBox = (role: string, name: string | undefined) => (role === "textbox" || role === "combobox") && /\b(search|find)\b/i.test(name ?? "");

/** The step kind (SPEC-5 §5.3 table) from what the step does. */
export function kindOf(s: RecipeStep): StepKind {
  if (s.extract) return "extract";
  if (s.gate) {
    const l = s.target?.label[0] ?? "";
    if (s.gate !== "SUBMIT") return "gate";
    return /\bsend\b/i.test(l) ? "send" : "submit";
  }
  const name = s.target?.name ?? s.target?.label[0];
  if (s.op === "TYPE") return isSearchBox(s.target?.role ?? "", name) ? "search" : "type";
  if (s.op === "SELECT") return "select";
  if (s.op === "CLICK" && s.target?.list) return "open_item"; // replay-lists A2: an item of a result list
  if (s.op === "CLICK" && paramsIn(name).length) return s.target?.role === "link" ? "play" : "open_item";
  return "click";
}

/**
 * The format 4 recipe fields from the learning run's checked steps. `pageOf`: what each page signature looked like;
 * `tagOf`: the run's value tags at the end (landmarks seen before a value was known are dropped now).
 */
export function toFormat4(i: {
  steps: readonly RecipeStep[]; startUrl?: string; host?: string; pageOf: Readonly<Record<string, PageSeen>>; tagOf: TagOf;
}): Pick<Recipe, "format" | "params" | "start" | "pages" | "steps"> | null {
  const start = startOf(i.startUrl, i.host);
  // RC-3 / RC-10 first (idempotent: a template holds no value): every path that saves a recipe (learning, demo, Teach,
  // Recorder import, the format 3 upgrade) goes through this one function, so none can save a value label.
  const normalised = normaliseSteps(i.steps, i.tagOf);
  if (!start) return null;
  const pages: Record<string, RecipePage> = {};
  const idOf = new Map<string, string>();
  const idForSig = (sig: string | undefined): string | undefined => {
    if (sig === undefined) return undefined;
    const known = idOf.get(sig);
    if (known) return known;
    const seen = i.pageOf[sig];
    if (!seen) return undefined;
    const landmarks = seen.landmarks.filter((l) => { const t = templateOf(l.name, i.tagOf); return !t.params.length && !t.blocked; }).slice(0, 3);
    const page: RecipePage = { url_pattern: seen.url_pattern, landmarks };
    const key = JSON.stringify(page);
    let id = Object.entries(pages).find(([, p]) => JSON.stringify(p) === key)?.[0];
    if (!id) { id = `p${Object.keys(pages).length + 1}`; pages[id] = page; }
    idOf.set(sig, id);
    return id;
  };
  // A page no snapshot was kept for (a gate the user passed): the start page pattern, no landmarks.
  const fallback = () => {
    const key = JSON.stringify({ url_pattern: start.url_pattern, landmarks: [] });
    const hit = Object.entries(pages).find(([, p]) => JSON.stringify(p) === key)?.[0];
    if (hit) return hit;
    const id = `p${Object.keys(pages).length + 1}`;
    pages[id] = { url_pattern: start.url_pattern, landmarks: [] };
    return id;
  };
  const steps = normalised.map((s0, at): RecipeStep => {
    const page = idForSig(s0.page) ?? fallback();
    const s: RecipeStep = { ...s0, page };
    if (s.target?.list) s.target = listTarget(s.target, s, normalised.slice(0, at), normalised.slice(at + 1), i.tagOf);
    if (s.target && !s.gate && !(s.target.list && s.target.name === undefined)) {
      const first = s.target.label[0]!;
      if (!MADE(s.target.role, first)) s.target = { ...s.target, name: s.target.name ?? first };
    }
    const kind = kindOf(s);
    s.kind = kind;
    const next = s0.expect?.next_page;
    if (s.expect?.next_page !== undefined) {
      const { next_page: _drop, ...rest } = s.expect;
      s.expect = rest;
    }
    const nextId = next !== undefined ? idForSig(next) : undefined;
    const name = s.target?.name;
    // CORE2-4 (PC-4): the postcondition the learning run checked (ready / box / item / composer, templates only) is
    // kept; the kind and the page id are this recipe's. Its WebArena-style checks are `checksOf(post)` (D-core2-45).
    const { checks: _c, page: _p, kind: _k, ...learnt } = (s0.post ?? {}) as Post;
    const post: Post = { ...learnt, kind };
    if (kind === "search" && s.value) post.query = `{${s.value.replace(/^session\./, "")}}`;
    if (s.target?.list) { delete post.header; delete post.title; } // a list item of a new value's results need not show the value
    else if (kind === "open_item" && name) post.header = name;
    if (nextId) post.page = nextId;
    s.post = post as NonNullable<RecipeStep["post"]>;
    if (!s.gate && s.op === "CLICK" && name && paramsIn(name).length) s.selectors = [[`aria/${name}`], [`text/${name}`]];
    return s;
  });
  // RC-1: the params: every value name a step types or chooses, and every {param} a template names.
  const names = new Map<string, RecipeParam>();
  // Every param is required: the run asks for one it lacks (V-3: run value, default, profile, then the user).
  const add = (n: string) => {
    if (names.has(n) || !/^[a-z][a-z0-9_]{0,39}$/.test(n)) return;
    const validator = validatorOfName(`session.${n}`);
    names.set(n, { name: n, type: validator === "date" ? "date" : "text", required: true });
  };
  for (const s of steps) {
    if (s.value && s.value !== "UNBOUND" && /^session\./.test(s.value)) add(s.value.slice("session.".length));
    for (const t of [s.intent, s.target?.name, ...(s.target?.label ?? []), ...(s.selectors ?? []).flat(), JSON.stringify(s.post ?? {})]) {
      for (const p of paramsIn(t)) add(p);
    }
  }
  return { format: 4, params: [...names.values()], start, pages, steps };
}

/**
 * Shortcut 288: the `fact` flag of every param, from the tidy call's `facts` (value names the model judged to be facts
 * about the user). Only a name a step really uses can be a fact (the model cannot invent one), and a secret never is.
 * Every other param is a task input (`fact: false`). With no tidy answer (`facts` undefined) the params are left
 * unmarked: scoping then uses the word list for them.
 */
// shortcut: only a learning run's tidy call sets `fact` (demo, Teach, import, the format 3 upgrade and old skills leave it unset: the word list decides) — upgrade: the recipe writer returns `facts` too; the upgrade copies the old flags (SHORTCUTS 297)
export function markFacts<P extends { name: string }>(params: readonly P[], steps: readonly RecipeStep[], facts: readonly string[] | undefined): (P & { fact?: boolean })[] {
  if (!facts) return [...params];
  const used = new Set(steps.flatMap((s) => (s.value && s.value !== "UNBOUND" ? [s.value] : [])));
  const ok = new Set(facts.filter((f) => used.has(f) && !isSecretName(f)));
  return params.map((p) => ({ ...p, fact: ok.has(`session.${p.name}`) }));
}

/** A search box of the page: a text field whose label says search / find (never a password box). */
export function searchBoxOf(snap: Snapshot): SnapEl | undefined {
  const boxes = snap.els.filter((e) => !e.secret && isSearchBox(e.role, e.label));
  return boxes.length === 1 ? boxes[0] : boxes.find((b) => b.state !== "filled") ?? boxes[0];
}

/**
 * The search a click on a list row needs first (SPEC-5 §7.2 whatsapp:search-before-open): the row's label is the
 * value `name` of this run, the page has a search box, and no saved step typed that value yet. Then code types the
 * value in the search box before the row is clicked (the filtered list is the one the replay finds again).
 */
export function searchFirst(
  snap: Snapshot, el: SnapEl | undefined, name: string | undefined, saved: readonly RecipeStep[], tried: readonly string[] = [],
): { boxId: number; name: string } | undefined {
  if (!el?.row || !name || !/^session\.[a-z0-9_]+$/.test(name)) return undefined;
  if (saved.some((s) => s.op === "TYPE" && s.value === name)) return undefined;
  // Code types the search for a row once per run (`tried`: text hashes of the rows searched for, whatever value name
  // the row read as then): a search that did not stick (a box that takes nothing) is not typed again and again until
  // the act limit; the row click then goes on to the explorer's own loop guard.
  if (el.label !== undefined && tried.includes(textHash(el.label))) return undefined;
  const box = searchBoxOf(snap);
  return box ? { boxId: box.id, name } : undefined;
}

// shortcut: the value name of a searched row that is no value yet comes from the brain's plan words ("Search the contact" -> session.contact) — upgrade: one order-values call that names the value for the row text
/** A value name for a row label the run has no value for yet: the noun of the plan's "Search the <noun>" item. */
export function searchNameFrom(plan: readonly string[] | undefined): string {
  return searchItemName(plan) ?? "session.search_text";
}

/** The value name of the plan's "Search the <noun>" item, or undefined when the plan has none (CORE2-4: no guess). */
export function searchItemName(plan: readonly string[] | undefined): string | undefined {
  for (const item of plan ?? []) {
    const m = /^search(?: for)? (?:the |a |an )?([a-z][a-z ]{1,30})$/i.exec(item.trim());
    if (m) return `session.${m[1]!.trim().toLowerCase().replace(/\s+/g, "_")}`;
  }
  return undefined;
}

/** True when `label` is the text of value `name` of this run (by hash). */
export const isValueOf = (label: string | undefined, name: string, tagOf: TagOf) => label !== undefined && tagOf(textHash(label)) === name;

/** The host of each recorded event: the newest NAVIGATE host before it, else `fallback`. */
function hostsOf(events: readonly TraceEvent[], fallback: string | undefined): (string | undefined)[] {
  let host = fallback;
  return events.map((e) => {
    if (e.type === "NAVIGATE") host = e.host.replace(/:\d+$/, "");
    return host;
  });
}

/**
 * RC-5 for a recording (demo, Teach): what each page signature of the trace looked like (URL pattern + landmark
 * candidates), from the value-blind snapshots the recorder uploaded. `toFormat4` turns them into page ids.
 */
export function pageOfTrace(trace: Pick<Trace, "events">, fallbackHost: string | undefined, tagOf: TagOf): Record<string, PageSeen> {
  const out: Record<string, PageSeen> = {};
  const hosts = hostsOf(trace.events, fallbackHost);
  trace.events.forEach((e, i) => {
    const host = hosts[i];
    if (!host || out[e.page_sig] || Object.keys(out).length >= PAGES_MAX) return;
    out[e.page_sig] = pageSeen(host, e.snapshot as Snapshot, tagOf);
  });
  return out;
}

/**
 * CORE2-3 follow-up (shortcut 284): a format 3 recipe as format 4, after a replay that did every step. `acted`: the
 * label of the element each step acted on in that replay (a value of the run becomes `{param}`, so an old skill that
 * found "chinnu" by a position or a literal label now finds the row of the order's own contact); `pageOf`: what each
 * step's page looked like then. The same `toFormat4` as a learning run. Null when it is format 4 already or has no
 * start (no site).
 */
export function upgradeFormat3(recipe: Recipe, i: {
  startUrl?: string; host?: string; pageOf: Readonly<Record<string, PageSeen>>; acted: Readonly<Record<string, string>>; tagOf: TagOf;
  /** step id -> the element acted on was a list row. */
  rows?: Readonly<Record<string, boolean>>;
}): Recipe | null {
  if (recipe.format === 4) return null;
  let pinned = false;
  const steps = recipe.steps.map((s): RecipeStep => {
    const seen = i.acted[s.id];
    if (!s.target || s.gate || !seen) return s;
    const label = savedLabel(seen.replace(/\s+/g, " ").trim(), i.tagOf);
    // Review fix (R2, RC-3): a list row whose text is no value of this order (a person's name the old skill found by
    // position, maybe the wrong one) is never saved as the step's fixed name: no upgrade, the skill stays format 3.
    if (i.rows?.[s.id] && (!label || !paramsIn(label).length)) pinned = true;
    if (!label || label.length > 200) return s;
    const rest = s.target.label.filter((l) => l !== label && l !== seen);
    const { name: _old, ...target } = s.target;
    return { ...s, target: { ...target, label: [label, ...rest].slice(0, 3), name: label } };
  });
  if (pinned) return null;
  const v4 = toFormat4({ steps, startUrl: i.startUrl, host: i.host ?? recipe.domains[0], pageOf: i.pageOf, tagOf: i.tagOf });
  if (!v4) return null;
  return { ...recipe, ...v4 };
}

/**
 * Review fix: the steps a draft saves. Format 4 when it has a start; else (no site: no start URL, no domain) the steps
 * are still normalised, so a format 3 fallback save never holds a value label either (RC-3 / RC-10).
 */
export function draftSteps(i: Parameters<typeof toFormat4>[0]): { v4: ReturnType<typeof toFormat4>; steps: RecipeStep[] } {
  const v4 = toFormat4(i);
  return { v4, steps: v4?.steps ?? normaliseSteps(i.steps, i.tagOf) };
}
