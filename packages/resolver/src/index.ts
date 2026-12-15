// Step resolver core (docs/04, docs/06). Pure TS: no DOM, no network, no db, so the extension
// and the server share it. Code owns the loop (R4): tiers T1 cache -> T2 rule -> T3 AI -> H (R6).
// T0 (official API) is v2. Every action, from any tier, is checked by code with `expect` (R5).
import {
  zAct, zActOp, zFieldState, zHandoverKind, zStepMethod,
  type Act, type HandoverKind, type RecipeStep, type StepMethod,
} from "@orchesh/shared";
import { scanGates, toTable, withoutSessionText, type PrefixTags, type Role, type SnapEl, type Snapshot } from "@orchesh/snapshot";
import type { StrictMatch } from "./v4.ts";
import { POST_POLL_MS } from "./postcond.ts";

export { zAct, zRecipe, zRecipeStep, type Act, type Recipe, type RecipeStep } from "@orchesh/shared";
export * from "./v4.ts";
export * from "./postcond.ts";

// ── Failure classes (docs/04 §4) ───────────────────────────────────────────

export const FAILURES = [
  "no_match", // no element matches the step target
  "ambiguous", // two or more elements match equally
  "expect_failed", // action ran, expect not met (partial save)
  "field_error", // field error after the action (new required field) -> missing_data
  "page_left", // URL path changed and the step did not expect it
  "stale_target", // target id not in the current table (L6)
  "bad_bind", // bind or file is not the step's or not in the fieldmap (L5)
  "invalid_act", // AI output failed act.schema
  "gate", // secret field, gate button or gate step: human only (R1)
  "blocked", // AI returned BLOCKED
  "ai_error", // AI call failed (caps, PII scan, API error)
  "portal_down", // executor error or timeout; never re-typed
] as const;
export type Failure = (typeof FAILURES)[number];

/** Gate the human sees for each failure. The extension gate detector may name a sharper one. */
export const FAILURE_GATE: Record<Failure, HandoverKind> = {
  no_match: zHandoverKind.enum.BLOCKED,
  ambiguous: zHandoverKind.enum.BLOCKED,
  expect_failed: zHandoverKind.enum.BLOCKED,
  field_error: zHandoverKind.enum.MISSING_DATA,
  page_left: zHandoverKind.enum.BLOCKED,
  stale_target: zHandoverKind.enum.BLOCKED,
  bad_bind: zHandoverKind.enum.BLOCKED,
  invalid_act: zHandoverKind.enum.BLOCKED,
  gate: zHandoverKind.enum.BLOCKED,
  blocked: zHandoverKind.enum.BLOCKED,
  ai_error: zHandoverKind.enum.BLOCKED,
  portal_down: zHandoverKind.enum.PORTAL_DOWN,
};

/** These go straight to the human: another tier must not act again on this page. */
const STOP = new Set<Failure>(["field_error", "page_left", "gate", "blocked", "ai_error", "portal_down"]);

// ── Fingerprints (cache value: role, label, near text, stable key, row title, position; never values) ───

/**
 * P3b (D-145): every field past `role` is optional, so cache rows written before `key` / `row` / `nth` read back as
 * they were. Match order is Playwright's selector preference: stable key > exact label > near text > position.
 */
export interface Fingerprint {
  role: Role;
  label?: string;
  near?: string;
  /** The control's stable site-written id (`SnapEl.key`: data-testid / id / name), set only on an unlabeled control. */
  key?: string;
  /** Title of the list / grid row this element is (`SnapEl.row`: a chat row): a row beats a plain control of the same label. */
  row?: string;
  /** 1-based place among the page's elements of this role (secret ones counted): last tie-break only. */
  nth?: number;
  /**
   * C1 (fast replay): the `page_sig` of the page this target worked on. Set only by a step that worked (cache `ok`), so a
   * stored fingerprint with a `sig` is "verified once on that page". Never used to find an element; `fastMatch` reads it.
   */
  sig?: string;
}

const CONTROLS = new Set<Role>(["textbox", "combobox", "checkbox", "radio", "file", "button", "tab"]);

const norm = (s: string | undefined) =>
  (s ?? "").toLowerCase().replace(/[*:]+/g, " ").replace(/\s+/g, " ").trim();
const tokens = (s: string) => new Set(norm(s).split(/[^a-z0-9]+/).filter(Boolean));

/** Dice score over word tokens, 0..1. */
function dice(a: string, b: string): number {
  const x = tokens(a);
  const y = tokens(b);
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const t of x) if (y.has(t)) both++;
  return (2 * both) / (x.size + y.size);
}

/** Closest labelled text or heading before element `i`, within 3 elements, not across a control. */
function nearText(s: Snapshot, i: number): string | undefined {
  for (let j = i - 1; j >= 0 && j >= i - 3; j--) {
    const e = s.els[j];
    if (!e || CONTROLS.has(e.role)) return undefined;
    if ((e.role === "text" || e.role === "heading") && e.label) return e.label;
  }
  return undefined;
}

const indexOf = (s: Snapshot, el: SnapEl) => s.els.findIndex((e) => e.id === el.id);
/** 1-based place of `el` among the elements of its role (the step saver's "link 2" counting). */
const nthOf = (s: Snapshot, el: SnapEl) => s.els.filter((e) => e.role === el.role).findIndex((e) => e.id === el.id) + 1;

export function fingerprint(s: Snapshot, el: SnapEl): Fingerprint {
  const fp: Fingerprint = { role: el.role };
  if (el.label) fp.label = el.label;
  const near = nearText(s, indexOf(s, el));
  if (near) fp.near = near;
  if (el.key) fp.key = el.key;
  if (el.row && el.label) fp.row = el.label;
  const nth = nthOf(s, el);
  if (nth > 0) fp.nth = nth;
  return fp;
}

/** The one element that carries this fingerprint, or undefined (missing or not unique). */
export function findByFingerprint(s: Snapshot, fp: Fingerprint): SnapEl | undefined {
  const cands = s.els.filter((e) => !e.secret && e.role === fp.role);
  // 1. stable key: one hit wins (an unlabeled control moved by new buttons before it).
  if (fp.key) {
    const k = cands.filter((e) => e.key === fp.key);
    if (k.length === 1) return k[0];
  }
  // 2. exact label; of equal labels, the list row when the fingerprint names one.
  let hits = cands.filter((e) => norm(e.label) === norm(fp.label));
  if (hits.length > 1 && fp.row !== undefined) {
    const rows = hits.filter((e) => e.row);
    if (rows.length) hits = rows;
  }
  // 3. near text.
  if (hits.length > 1) hits = hits.filter((e) => norm(nearText(s, indexOf(s, e))) === norm(fp.near));
  // 4. position, only to split what is still tied (not when a saved key went missing: the page changed there).
  if (hits.length > 1 && fp.nth !== undefined && !fp.key) hits = hits.filter((e) => nthOf(s, e) === fp.nth);
  return hits.length === 1 ? hits[0] : undefined;
}

/**
 * C1 (fast replay, SPEC fast-replay): may a replay step act with no model call and no Opus confirm? Yes only when the stored
 * fingerprint (the step worked once: `sig` = page_sig of that page) matches THIS page: the same page_sig, the target found
 * exactly once by role / label / neighbours, and the step's own match rule finds the same element. Anything else is drift:
 * the caller keeps its confirm and the resolver's tiers (heal on a miss). Pure; never reads a value.
 */
export function fastMatch(snap: Snapshot, cached: Fingerprint | undefined, rule: SnapEl | undefined, o: { paramTarget?: boolean } = {}): { ok: true; el: SnapEl } | { ok: false; why: string } {
  if (!cached) return { ok: false, why: "no verified fingerprint" };
  if (cached.sig === undefined) return { ok: false, why: "fingerprint has no page" };
  if (cached.sig !== snap.page_sig) return { ok: false, why: "page changed" };
  // A `{param}` target keeps no label (R2: it would be the value): its row is role + page only, the step's strict match (by the
  // run's value hashes) names the element, and it must be of the saved role.
  if (o.paramTarget) {
    if (!rule || rule.secret) return { ok: false, why: "step rule finds no element" };
    return rule.role === cached.role && cached.label === undefined ? { ok: true, el: rule } : { ok: false, why: "role differs" };
  }
  const el = findByFingerprint(snap, cached);
  if (!el) return { ok: false, why: "target not found once" };
  if (el.secret) return { ok: false, why: "secret field" };
  if (!rule || rule.id !== el.id) return { ok: false, why: "step rule disagrees" };
  return { ok: true, el };
}

// ── T2 rule matcher: exact label -> fuzzy label -> near text ───────────────

export type Match = "cache" | "exact" | "fuzzy" | "near" | "ai";
type RuleMatch = { el: SnapEl; match: Match } | { el?: undefined; failure: "no_match" | "ambiguous" };

const FUZZY_MIN = 0.6;

/** Unique best scorer at or above FUZZY_MIN; ties are ambiguous. */
function best(cands: SnapEl[], score: (e: SnapEl) => number): SnapEl | "ambiguous" | undefined {
  let top: SnapEl | undefined;
  let topScore = 0;
  let tie = false;
  for (const e of cands) {
    const v = score(e);
    if (v < FUZZY_MIN || v < topScore) continue;
    tie = v === topScore;
    if (v > topScore) { top = e; topScore = v; }
  }
  return tie ? "ambiguous" : top;
}

export function ruleMatch(step: RecipeStep, s: Snapshot): RuleMatch {
  if (!step.target) return { failure: "no_match" };
  const labels = step.target.label.map(norm);
  const cands = s.els.filter((e) => !e.secret && e.role === step.target!.role);

  // `#<key>` (step-saver labelsOf, D-116): the control's stable site-written id. Case-sensitive, like the attribute.
  const keys = step.target.label.filter((l) => l.startsWith("#")).map((l) => l.slice(1));
  const keyed = keys.length ? cands.filter((e) => e.key !== undefined && keys.includes(e.key)) : [];
  if (keyed.length === 1) return { el: keyed[0]!, match: "exact" };
  if (keyed.length > 1) return { failure: "ambiguous" };

  const exact = cands.filter((e) => labels.includes(norm(e.label)));
  if (exact.length === 1) return { el: exact[0]!, match: "exact" };
  if (exact.length > 1) return { failure: "ambiguous" };

  const score = (t: string | undefined) => (t ? Math.max(...labels.map((l) => (norm(t) === l ? 1 : dice(t, l)))) : 0);
  const fuzzy = best(cands, (e) => score(e.label));
  if (fuzzy === "ambiguous") return { failure: "ambiguous" };
  if (fuzzy) return { el: fuzzy, match: "fuzzy" };

  const near = best(cands, (e) => score(nearText(s, indexOf(s, e))));
  if (near && near !== "ambiguous") return { el: near, match: "near" };
  // Positional label ("link 2": an element saved with no label of its own, step-saver labelsOf): the n-th element of
  // that role on the page, counted the same way (secret ones included).
  // shortcut: position only — upgrade: a stable neighbour fingerprint (SHORTCUTS 206)
  for (const l of step.target.label) {
    const m = new RegExp(`^${step.target.role} (\\d+)$`).exec(l.trim());
    const el = m ? s.els.filter((e) => e.role === step.target!.role)[Number(m[1]) - 1] : undefined;
    if (el && !el.secret) return { el, match: "near" };
  }
  return near === "ambiguous" ? { failure: "ambiguous" } : { failure: "no_match" };
}

// ── expect checker (R5: code checks, the model never grades itself) ────────

/** `gate`: the gate kind the human sees, when the failure names a sharper one than FAILURE_GATE. */
export type Check = { ok: true } | { ok: false; failure: Failure; detail: string; gate?: HandoverKind };

/**
 * Checks the step's expect on a snapshot. `fp` names the element the state checks apply to
 * (re-found by fingerprint, because ids can shift when error lines appear).
 */
export function checkExpect(step: RecipeStep, s: Snapshot, fp: Fingerprint | undefined): Check {
  const x = step.expect ?? {};
  if (x.next_page !== undefined && s.page_sig !== x.next_page)
    return { ok: false, failure: "expect_failed", detail: `page ${s.page_sig} is not ${x.next_page}` };
  if (x.visible_label !== undefined && !s.els.some((e) => norm(e.label).includes(norm(x.visible_label))))
    return { ok: false, failure: "expect_failed", detail: `"${x.visible_label}" not visible` };
  if (x.state === undefined && !x.no_field_error) return { ok: true };

  const el = fp && findByFingerprint(s, fp);
  if (!el) return { ok: false, failure: "expect_failed", detail: "target not found after action" };
  if (x.no_field_error) {
    if (el.state === zFieldState.enum.error) return { ok: false, failure: "field_error", detail: `field error on "${el.label ?? el.role}"` };
    // Error lines follow their field: scan forward to the next control.
    for (const e of s.els.slice(indexOf(s, el) + 1)) {
      if (CONTROLS.has(e.role)) break;
      if (e.role === "error") return { ok: false, failure: "field_error", detail: `error after "${el.label ?? el.role}": ${e.label ?? "(hidden)"}` };
    }
  }
  if (x.state !== undefined && el.state !== x.state)
    return { ok: false, failure: "expect_failed", detail: `"${el.label ?? el.role}" is ${el.state ?? "unknown"}, want ${x.state}` };
  return { ok: true };
}

// ── Cache store (T1). Server: Drizzle on resolver_cache (./server.ts) ──────

/** Keyed by page signature + step key for the current user. Fingerprints only (no values). */
export interface CacheStore {
  /** Fresh entry only: an entry whose last failure is newer than its last success is stale. */
  lookup(pageSig: string, key: string): Promise<Fingerprint | undefined>;
  /** Write or replace the fingerprint, bump hits, set last_ok. */
  ok(pageSig: string, key: string, fp: Fingerprint): Promise<void>;
  /** Set last_fail. */
  fail(pageSig: string, key: string): Promise<void>;
}

/** Cache key for a step. Step id is in it so two steps with the same intent on one page never share a target. */
const cacheKey = (step: RecipeStep) => `${step.id}|${step.intent}`;
/** The cache page + key of a step as `resolve` computes them (`v4`: ResolveDeps.cacheKey, else the page signature). */
export const cacheSlot = (step: RecipeStep, snap: Snapshot, v4?: { page: string; key: string }) => ({ page: v4?.page ?? snap.page_sig, key: v4?.key ?? cacheKey(step) });

// ── resolve(): walk the tiers ──────────────────────────────────────────────

export interface AiTurnInput {
  turn: number;
  /** intent, target hints, op, bind/file names, expect. Never a value. */
  step: RecipeStep;
  page_sig: string;
  /** Value-blind table from aiTable(): scrubbed, session values masked, toTable() (docs/03). */
  table: string;
  /** Code-written reason the last try failed (labels only). */
  last_failure?: string;
  /** The page as code sees it (server side only: a self-heal builds its own masked table from it, never sent as is). */
  snapshot?: Snapshot;
}

export interface ResolveDeps {
  cache: CacheStore;
  /** Runs one act in the page (extension; value swap-in by bind happens there, B4.4) and returns the next snapshot. Throws on timeout. */
  execute(act: Act): Promise<Snapshot>;
  /** One AI turn (ai-proxy, injected by B4.3). Its answer is validated here before anything runs. */
  aiResolve(input: AiTurnInput): Promise<Act>;
  /** Bind names in the skill fieldmap (L5). */
  binds: ReadonlySet<string>;
  /**
   * R2 backstop (D-143): this session's value tags (textHash -> name, and the H1 prefix hashes), read per AI turn so a
   * value saved mid-run counts. The AI table goes through withoutSessionText, the same as the explorer's.
   */
  sessionTags(): Promise<{ names: ReadonlyMap<string, string>; prefix?: PrefixTags }>;
  /** P2 (D-144): page-text guard run before the masking (the injection scrub). Same ids; labels only. */
  scrub?(s: Snapshot): Snapshot;
  /**
   * Format 4 (CORE2-3, RC-6): the strict target match (role + filled name, selectors as fallbacks) in place of the
   * label rules (exact / fuzzy / near / position). Two matches are a miss, never the first.
   */
  strict?(step: RecipeStep, s: Snapshot): StrictMatch;
  /**
   * Format 4 (RC-7): the cache tier's page id and key (hash of intent template, page id, param names). Unset with
   * `strict`: no cache tier for this step (its target names a param: a fingerprint would hold the value).
   */
  cacheKey?: { page: string; key: string };
  /**
   * C1: where a `{param}` step (no `cacheKey`: its fingerprint would hold the value) leaves its "worked here" row after a success:
   * role + page signature only (no label, no neighbour, so no value). `fastMatch` reads it with `paramTarget`.
   */
  sigOnly?: { page: string; key: string };
  /** Format 4 (RC-5): the check after an act (page identity, field state) in place of the page-left rule + checkExpect. */
  check?(step: RecipeStep, after: Snapshot, fp: Fingerprint | undefined): Check;
  /**
   * The most AI turns of the T3 tier for this step (default MAX_AI_TURNS = 3). Format 4 self-heal: 1 (SPEC-5 RC-8:
   * one re-inference per step miss, then the user), so a wrong look is never asked twice more.
   */
  aiTurnsMax?: number;
  /**
   * CORE2-4 (SPEC-5 §5.3): a fresh look at the page after `waitMs` (undefined: none could be had). Set: a check that
   * fails as `expect_failed` after an act is looked at again at POST_POLL_MS (100 / 250 / 500 / 1000 ms …, ~5 s)
   * before it counts as a miss: a page that draws its result later is not a failure.
   */
  look?(waitMs: number): Promise<Snapshot | undefined>;
}

/** The value-blind table the AI repair sees: injection scrub, then session-value masking, then toTable (escaped). */
export async function aiTable(snap: Snapshot, deps: Pick<ResolveDeps, "sessionTags" | "scrub">): Promise<string> {
  const tags = await deps.sessionTags();
  return toTable(withoutSessionText(deps.scrub ? deps.scrub(snap) : snap, tags.names, tags.prefix));
}

interface Base { aiTurns: number; snapshot: Snapshot }
interface StepOk extends Base {
  ok: true;
  method: StepMethod;
  match: Match;
  act: Act;
  /** false when the expect was already true and nothing was typed again (idempotent). */
  acted: boolean;
}
interface StepFail extends Base {
  ok: false;
  method: StepMethod;
  failure: Failure;
  gate: HandoverKind;
  detail: string;
  /** Replay-lists B2: acts this step sent to the page before it failed (0 = nothing ran: a fresh try cannot act twice). */
  sent?: number;
}
type StepResult = StepOk | StepFail;

const MAX_AI_TURNS = 3; // R4
/** Replay-lists B1: looks after a WAIT answer per step (the page settles: the extension's look waits for a quiet page). */
export const WAIT_LOOKS = 2;
/** Replay-lists B1: the wait before that look. */
export const WAIT_SETTLE_MS = 1000;

const clip = (s: string) => (s.length > 120 ? `${s.slice(0, 119)}…` : s);
const isFieldOp = (op: Act["op"]) => op === zActOp.enum.TYPE || op === zActOp.enum.SELECT || op === zActOp.enum.UPLOAD;
const isFieldOrClick = (op: Act["op"]) => op === zActOp.enum.CLICK || isFieldOp(op);

/**
 * Live run 4: the drop place of a DRAG step on this page, by CODE: the saved place (`step.to`: role + labels, `#key` too)
 * found by the same rules as a step's target. None or two that fit: undefined (the step is a miss; never the first of two).
 */
export function dropTargetId(step: RecipeStep, s: Snapshot): number | undefined {
  if (!step.to) return undefined;
  const m = ruleMatch({ ...step, target: { role: step.to.role, label: step.to.label } }, s);
  return m.el?.id;
}

/** Code-side checks on any act before it runs (L5, L6, R1). */
function vetAct(act: Act, step: RecipeStep, s: Snapshot, binds: ReadonlySet<string>): Check & { el?: SnapEl } {
  const el = act.target_id === undefined ? undefined : s.els.find((e) => e.id === act.target_id);
  if (act.target_id !== undefined && !el) return { ok: false, failure: "stale_target", detail: `id ${act.target_id} not in table` };
  if (act.op === zActOp.enum.DRAG) {
    // Live run 4: the drop place must be on this page and never a gate control or a secret box (R1).
    const drop = act.to_id === undefined ? undefined : s.els.find((e) => e.id === act.to_id);
    if (!drop || act.to_id === act.target_id) return { ok: false, failure: "no_match", detail: "the place to drop onto is not on the page exactly once" };
    const g = scanGates(s).controls.get(drop.id);
    if (drop.secret || g) return { ok: false, failure: "gate", detail: `"${drop.label ?? drop.role}" is a gate control`, gate: g };
    if (el && scanGates(s).controls.get(el.id)) return { ok: false, failure: "gate", detail: `"${el.label ?? el.role}" is a gate control`, gate: scanGates(s).controls.get(el.id) };
  }
  // R1: the shared gate rules (@orchesh/snapshot scanGates, the same the extension uses) name the controls of a gate.
  const gate = el && isFieldOrClick(act.op) ? scanGates(s).controls.get(el.id) : undefined;
  if (el?.secret) return { ok: false, failure: "gate", detail: `"${el.label ?? el.role}" is a secret field`, gate };
  if (gate) return { ok: false, failure: "gate", detail: `"${el?.label ?? el?.role}" is a ${gate} gate control`, gate };
  if (isFieldOp(act.op) && el && el.role !== step.target?.role)
    return { ok: false, failure: "no_match", detail: `"${el.label ?? el.role}" is a ${el.role}, the step needs a ${step.target?.role}` };
  // shortcut: a SELECT saved with a static `option` (no value name) cannot be repaired by the AI (act.schema needs `bind` for SELECT) — upgrade: add `option` to act.schema / zAct for repair
  // v3 saved step: a SELECT of a static option label (`option`, recorded from the page, never a value) has no bind.
  const optionSelect = act.op === zActOp.enum.SELECT && step.value === undefined && step.option !== undefined && act.bind === undefined;
  if ((act.op === zActOp.enum.TYPE || act.op === zActOp.enum.SELECT) && !optionSelect && (act.bind !== step.value || !binds.has(act.bind ?? "")))
    return { ok: false, failure: "bad_bind", detail: `bind ${act.bind ?? "(none)"} is not this step's fieldmap bind` };
  if (act.op === zActOp.enum.UPLOAD && act.file !== step.file)
    return { ok: false, failure: "bad_bind", detail: `file ${act.file ?? "(none)"} is not this step's file` };
  return el ? { ok: true, el } : { ok: true };
}

/**
 * Resolves and runs one action step. Returns the tier that succeeded, or a failure for the human.
 * The outer loop (B4.3) owns gates detected on the page, the field_review stop and step logging.
 */
export async function resolve(step: RecipeStep, snap: Snapshot, deps: ResolveDeps): Promise<StepResult> {
  const r = await resolveTiers(step, snap, deps);
  // C1: a failed `{param}` step must not keep its role + page row (it would keep skipping the Q4 confirm): mark it stale like a cache row.
  if (!r.ok && deps.sigOnly) await deps.cache.fail(deps.sigOnly.page, deps.sigOnly.key);
  return r;
}

async function resolveTiers(step: RecipeStep, snap: Snapshot, deps: ResolveDeps): Promise<StepResult> {
  let aiTurns = 0;
  let sent = 0;
  const human = (failure: Failure, detail: string, gate = FAILURE_GATE[failure]): StepFail => ({
    ok: false, method: zStepMethod.enum.human, failure, gate, detail, aiTurns, snapshot: snap, sent,
  });
  if (step.gate) return human("gate", `gate step ${step.gate}`, step.gate); // R1
  if (!step.op || !step.target) return human("no_match", "step has no op or target");

  const key = deps.cacheKey?.key ?? cacheKey(step);
  const page = deps.cacheKey?.page ?? snap.page_sig;
  const useCache = !deps.strict || !!deps.cacheKey;
  const path = snap.url_path;
  const after = (fp: Fingerprint | undefined): Check => (deps.check ? deps.check(step, snap, fp) : checkExpect(step, snap, fp));
  let acted = false;
  let fpSig = snap.page_sig; // the page the fingerprint of the act that worked was taken on (C1)

  /** Acts on `act` (unless idempotent and already met), then checks expect on the next snapshot. */
  const attempt = async (act: Act, el: SnapEl | undefined): Promise<Check & { fp?: Fingerprint }> => {
    const vet = vetAct(act, step, snap, deps.binds);
    if (!vet.ok) return vet;
    const fp = el && fingerprint(snap, el);
    fpSig = snap.page_sig;
    if (step.idempotent && isFieldOp(act.op) && step.expect?.state && checkExpect(step, snap, fp).ok) {
      acted = false; // re-read state first; never re-type a filled valid field
      return { ok: true, fp };
    }
    try {
      sent++;
      snap = await deps.execute(act);
    } catch (e) {
      return { ok: false, failure: "portal_down", detail: clip(`executor: ${e instanceof Error ? e.message : String(e)}`) };
    }
    acted = true;
    if (!deps.check && snap.url_path !== path && step.expect?.next_page === undefined)
      return { ok: false, failure: "page_left", detail: `left ${path} for ${snap.url_path}` };
    let check = after(fp);
    for (let i = 0; !check.ok && check.failure === "expect_failed" && deps.look && i < POST_POLL_MS.length; i++) {
      const next = await deps.look(POST_POLL_MS[i]!);
      if (!next) break;
      snap = next;
      check = after(fp);
    }
    return check.ok ? { ok: true, fp } : check;
  };

  const win = async (method: StepMethod, match: Match, act: Act, fp: Fingerprint | undefined): Promise<StepOk> => {
    if (fp && useCache) await deps.cache.ok(page, key, { ...fp, sig: fpSig });
    else if (fp && deps.sigOnly) await deps.cache.ok(deps.sigOnly.page, deps.sigOnly.key, { role: fp.role, sig: fpSig }); // success at T1/T2/T3 writes or bumps the cache entry
    return { ok: true, method, match, act, acted, aiTurns, snapshot: snap };
  };
  // Live run 4: code finds the drop place of a DRAG step (the repair AI names only the item to move).
  const withDrop = (s: Snapshot): { to_id?: number } => { const id = dropTargetId(step, s); return id === undefined ? {} : { to_id: id }; };
  const stepAct = (el: SnapEl, match: Match): Act => ({
    op: step.op!, target_id: el.id, bind: step.value, file: step.file, reason: clip(`${match}: ${el.label ?? el.role}`),
    ...(step.op === zActOp.enum.DRAG ? withDrop(snap) : {}),
  });

  let last: string | undefined;

  // T1 cache
  const cached = useCache ? await deps.cache.lookup(page, key) : undefined;
  if (cached) {
    const el = findByFingerprint(snap, cached);
    if (el) {
      const act = stepAct(el, "cache");
      const r = await attempt(act, el);
      if (r.ok) return win(zStepMethod.enum.cache, "cache", act, r.fp);
      await deps.cache.fail(page, key);
      if (STOP.has(r.failure)) return human(r.failure, r.detail, r.gate);
      last = r.detail;
    } else {
      await deps.cache.fail(page, key);
      last = "cached target not on page";
    }
  }

  // T2 rules (format 4: the strict match)
  const m = deps.strict ? deps.strict(step, snap) : ruleMatch(step, snap);
  if (m.el) {
    const act = stepAct(m.el, m.match);
    const r = await attempt(act, m.el);
    if (r.ok) return win(zStepMethod.enum.rule, m.match, act, r.fp);
    if (STOP.has(r.failure)) return human(r.failure, r.detail, r.gate);
    last = r.detail;
  } else {
    last = "detail" in m && typeof m.detail === "string" ? m.detail : m.failure === "ambiguous" ? "two or more elements match the target labels" : "no element matches the target labels";
  }

  // T3 AI, max 3 turns (R4)
  let lastFailure: Failure = "no_match";
  const maxTurns = Math.min(MAX_AI_TURNS, Math.max(0, deps.aiTurnsMax ?? MAX_AI_TURNS));
  // Replay-lists B1: a WAIT answer ("the results are still loading") is no failed try: the page gets time to settle and
  // the model looks again, up to WAIT_LOOKS times per step, but never past R7's 3 model calls per step in all.
  let waits = 0;
  while (aiTurns < Math.max(maxTurns, Math.min(MAX_AI_TURNS, maxTurns + waits))) { // R7: never more than 3 model calls per step
    aiTurns++;
    let raw: unknown;
    try {
      raw = await deps.aiResolve({ turn: aiTurns, step, page_sig: snap.page_sig, table: await aiTable(snap, deps), last_failure: last, snapshot: snap });
    } catch (e) {
      return human("ai_error", clip(e instanceof Error ? e.message : String(e)));
    }
    const parsed = zAct.safeParse(raw); // trust boundary: never run unvalidated model output
    if (!parsed.success) { lastFailure = "invalid_act"; last = "answer did not match the act schema"; continue; }
    const { to_id: _modelDrop, ...answer } = parsed.data;
    void _modelDrop; // the drop place is code's (the saved step's `to`), never the model's
    const act: Act = answer.op === zActOp.enum.DRAG ? { ...answer, ...withDrop(snap) } : answer;
    if (act.op === zActOp.enum.BLOCKED) return human("blocked", clip(act.reason));
    if (act.op === zActOp.enum.WAIT) {
      const next = waits < WAIT_LOOKS && deps.look ? await deps.look(WAIT_SETTLE_MS) : undefined;
      if (next) { waits++; snap = next; last = "the page was given time to settle; this is the page now"; continue; }
      lastFailure = "expect_failed"; last = "the page did not settle after waiting";
      continue;
    }

    if (act.op === zActOp.enum.DONE) {
      // The model says the expect is already true. Code checks it on the current table.
      const vet = vetAct(act, step, snap, deps.binds);
      const el = vet.ok ? vet.el ?? (deps.strict ? deps.strict(step, snap) : ruleMatch(step, snap)).el : undefined;
      const fp = el && fingerprint(snap, el);
      fpSig = snap.page_sig;
      const check = vet.ok ? after(fp) : vet;
      if (check.ok) { acted = false; return win(zStepMethod.enum.ai, "ai", act, fp); }
      if (STOP.has(check.failure)) return human(check.failure, check.detail, check.gate);
      lastFailure = check.failure; last = `DONE rejected: ${check.detail}`;
      continue;
    }

    const el = act.target_id === undefined ? undefined : snap.els.find((e) => e.id === act.target_id);
    const r = await attempt(act, el);
    // Only an act on the step's own kind of element can be cached; a modal close is not the step's target.
    if (r.ok) return win(zStepMethod.enum.ai, "ai", act, el?.role === step.target.role ? r.fp : undefined);
    if (STOP.has(r.failure)) return human(r.failure, r.detail, r.gate);
    lastFailure = r.failure; last = r.detail;
  }
  return human(lastFailure, `AI turns used up: ${last ?? ""}`);
}
