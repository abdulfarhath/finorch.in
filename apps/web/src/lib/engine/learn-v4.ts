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
import { landmarksOf, pagePattern, templateOf, type Post, type TagOf } from "@orchesh/resolver";
import { paramsIn, validatorOfName, type Landmark, type Recipe, type RecipePage, type RecipeParam, type RecipeStep, type StepKind } from "@orchesh/shared";
import { textHash, type SnapEl, type Snapshot } from "@orchesh/snapshot";
import type { Tx } from "@orchesh/db";
import { sessionValueTags } from "./explorer";

/** What a page signature looked like while learning: its URL pattern and landmark candidates (re-checked at the end). */
export type PageSeen = { url_pattern: string; landmarks: Landmark[] };

/** Landmark candidates kept per page while learning; the end keeps the first 3 that hold no value. */
const CANDIDATES = 6;
/** Pages remembered per learning run. */
export const PAGES_MAX = 40;

/** textHash -> tag of every value the run can see (its own names, the profile's, "a value of an earlier order"). */
export async function tagsOfRun(tx: Tx, runId: string): Promise<TagOf> {
  const { exact } = await sessionValueTags(tx, runId);
  return (h) => exact.get(h);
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

/** RC-3 / RC-10 on saved steps: labels and intents with values become templates; blocked texts are dropped. */
export function normaliseSteps(steps: readonly RecipeStep[], tagOf: TagOf): RecipeStep[] {
  return steps.map((s) => {
    const it = templateOf(s.intent, tagOf);
    const intent = it.blocked ? `${(s.op ?? s.gate ?? "step").toLowerCase()} ${s.target?.role ?? ""}`.trim() : it.text;
    if (!s.target) return { ...s, intent };
    const labels = s.target.label.map((l) => (MADE(s.target!.role, l) ? l : savedLabel(l, tagOf))).filter((l): l is string => !!l);
    const name = s.target.name === undefined ? undefined : savedLabel(s.target.name, tagOf);
    const target = { ...s.target, label: labels.length ? labels : [`${s.target.role} 1`], ...(name !== undefined ? { name } : {}) };
    if (s.target.name !== undefined && name === undefined) delete (target as { name?: string }).name;
    return { ...s, intent, target };
  });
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
  if (s.gate) {
    const l = s.target?.label[0] ?? "";
    if (s.gate !== "SUBMIT") return "gate";
    return /\bsend\b/i.test(l) ? "send" : "submit";
  }
  const name = s.target?.name ?? s.target?.label[0];
  if (s.op === "TYPE") return isSearchBox(s.target?.role ?? "", name) ? "search" : "type";
  if (s.op === "SELECT") return "select";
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
  const steps = i.steps.map((s0): RecipeStep => {
    const page = idForSig(s0.page) ?? fallback();
    const s: RecipeStep = { ...s0, page };
    if (s.target && !s.gate) {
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
    // kept; the kind and the page id are this recipe's. Its WebArena-style checks are `checksOf(post)` (D-core2-41).
    const { checks: _c, page: _p, kind: _k, ...learnt } = (s0.post ?? {}) as Post;
    const post: Post = { ...learnt, kind };
    if (kind === "search" && s.value) post.query = `{${s.value.replace(/^session\./, "")}}`;
    if (kind === "open_item" && name) post.header = name;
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
  snap: Snapshot, el: SnapEl | undefined, name: string | undefined, saved: readonly RecipeStep[],
): { boxId: number; name: string } | undefined {
  if (!el?.row || !name || !/^session\.[a-z0-9_]+$/.test(name)) return undefined;
  if (saved.some((s) => s.op === "TYPE" && s.value === name)) return undefined;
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
