/**
 * Teach, code side (B6.2, docs/05 §3): value-blind trace text for the recipe writer, the deterministic checker,
 * the dry run on the stored snapshots and the keyword part of the placement score. Pure: no DB, no network.
 * The model never grades its own recipe (R5): everything here is code.
 */
import type { DryRunStep } from "@orchesh/db";
import { checkExpect, fingerprint, ruleMatch } from "@orchesh/resolver";
import {
  type Fieldmap, type FieldValidator, type Gates, type Recipe, type RecipeStep, type Trace, type TraceEvent,
  zActOp, zFieldmap, zGates, zRecipe, isSessionFileName, isSessionValueName, labelOfName, validatorOfName,
} from "@orchesh/shared";
import { toTable, type Snapshot } from "@orchesh/snapshot";

// ── Fieldmap variable and known value names (v3: names come from the session, DATA_MODEL §4) ──

/** A value name a skill may name: any `session.<snake_case>` name. Its label and validator follow from the name. */
export function knownBind(bind: string): { label: string; validator?: FieldValidator } | null {
  if (!isSessionValueName(bind)) return null;
  const validator = validatorOfName(bind);
  return { label: labelOfName(bind), ...(validator ? { validator } : {}) };
}

/** `{{fieldmap}}` for the recipe writer: the session's value and file names + labels. No values. */
export function fieldmapVar(names: { values: string[]; files: string[] }): string {
  const binds = names.values.filter(isSessionValueName).map((n) => `${n} = "${labelOfName(n)}"`);
  const docs = names.files.filter(isSessionFileName).map((n) => `${n} = "${labelOfName(n)}" (UPLOAD file)`);
  return [...binds, ...docs].join("\n");
}

// ── Trace text (value-blind: toTable only, never text_hashes) ──────────────

const snap = (e: TraceEvent): Snapshot => e.snapshot;

const elText = (e: TraceEvent, id: number) => {
  const el = e.snapshot.els.find((x) => x.id === id);
  if (!el) return `[${id}] (not in snapshot)`;
  return `[${id}] ${el.role}${el.label !== undefined ? ` ${JSON.stringify(el.label)}` : ""}`;
};

/** `{{trace}}`: each page once as its value-blind table, then the ordered events. */
export function traceVar(trace: Trace): string {
  const pages = new Map<string, string>();
  const lines: string[] = [];
  trace.events.forEach((e, i) => {
    if (!pages.has(e.page_sig)) pages.set(e.page_sig, toTable(snap(e)));
    const n = `${i + 1}.`;
    switch (e.type) {
      case "NAVIGATE": lines.push(`${n} NAVIGATE host=${e.host} page=${e.page_sig}`); break;
      case "GATE": lines.push(`${n} GATE kind=${e.kind} page=${e.page_sig}`); break;
      case zActOp.enum.CLICK: lines.push(`${n} CLICK page=${e.page_sig} target=${elText(e, e.target)}`); break;
      case zActOp.enum.UPLOAD: lines.push(`${n} UPLOAD page=${e.page_sig} target=${elText(e, e.target)} file_selected`); break;
      case zActOp.enum.TYPE:
        lines.push(`${n} TYPE page=${e.page_sig} target=${elText(e, e.target)} bind=${e.bind ?? "UNBOUND"}`); break;
      case zActOp.enum.SELECT:
        lines.push(`${n} SELECT page=${e.page_sig} target=${elText(e, e.target)} ${
          e.option !== undefined ? `option=${JSON.stringify(e.option)}` : `bind=${e.bind ?? "UNBOUND"}`}`);
        break;
    }
  });
  const tables = [...pages].map(([sig, t]) => `## page ${sig}\n${t}`);
  return `# Pages\n${tables.join("\n\n")}\n\n# Events\n${lines.join("\n")}`;
}

// ── Step ↔ stored snapshot alignment ───────────────────────────────────────

const hasTarget = (e: TraceEvent): e is Extract<TraceEvent, { target: number }> => "target" in e;

/**
 * Index of the trace event each step was demonstrated at, in order. Prefers the event whose own target is the
 * element the rule matcher finds for the step; else the first event on the step's page after the previous step.
 */
export function alignSteps(steps: RecipeStep[], events: TraceEvent[]): (number | undefined)[] {
  let cursor = 0;
  return steps.map((s) => {
    const on = (from: number) => events.map((e, i) => ({ e, i })).filter(({ e, i }) => i >= from && e.page_sig === s.page);
    let cands = on(cursor);
    if (!cands.length) cands = on(0); // the writer may reorder steps
    let pick: number | undefined;
    if (s.gate != null) pick = cands.find(({ e }) => e.type === "GATE" && e.kind === s.gate)?.i;
    else if (s.target) {
      pick = cands.find(({ e }) => hasTarget(e) && ruleMatch(s, snap(e)).el?.id === e.target)?.i
        ?? cands.find(({ e }) => ruleMatch(s, snap(e)).el)?.i;
    }
    pick ??= cands[0]?.i;
    if (pick !== undefined) cursor = pick + 1;
    return pick;
  });
}

// ── Deterministic checker ──────────────────────────────────────────────────

/** docs/05 §3: SUBMIT / PAYMENT must be gate steps. */
// shortcut: submit/payment steps are spotted by words in the intent and target labels — upgrade: use the B5.5 gate detector result recorded on the trace event
const SUBMIT_WORDS = /\b(submit|final submit|pay|payment|make payment|proceed to pay|e-?sign|file return)\b/i;

export interface CheckResult {
  ok: boolean;
  recipe?: Recipe;
  fieldmap: Fieldmap;
  gates: Gates;
  problems: string[];
  warnings: string[];
}

/**
 * zRecipe + fieldmap/gates built from the recipe and cross-checked + every bind is a known profile field +
 * every step page and target is found in its stored snapshot + every trace gate has a gate step + domains = hosts.
 */
export function checkRecipe(raw: unknown, trace: Trace, aligned?: (number | undefined)[]): CheckResult {
  const problems: string[] = [];
  const warnings: string[] = [];
  const fieldmap: Fieldmap = {};
  const gates: Gates = [];
  const parsed = zRecipe.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, fieldmap, gates, warnings, problems: parsed.error.issues.map((i) => `recipe ${i.path.join(".")}: ${i.message}`) };
  }
  const recipe = parsed.data;
  const events = trace.events;
  const at = aligned ?? alignSteps(recipe.steps, events);
  const pages = new Set(events.map((e) => e.page_sig));

  const ids = new Set<string>();
  recipe.steps.forEach((s, n) => {
    const p = (msg: string) => problems.push(`Step ${s.id}: ${msg}`);
    if (ids.has(s.id)) p("step id is used twice");
    ids.add(s.id);
    if (!pages.has(s.page)) p("its page was not seen in the demonstration");

    if (s.gate != null) {
      gates.push({ kind: s.gate, where: { step_id: s.id, page: s.page } });
      return;
    }
    const labels = [s.intent, ...(s.target?.label ?? [])].join(" ");
    if (SUBMIT_WORDS.test(labels)) p("looks like a submit or payment action; it must be a gate step (R1)");
    if (s.op === zActOp.enum.TYPE || s.op === zActOp.enum.SELECT) {
      const known = s.value ? knownBind(s.value) : null;
      // shortcut: an UNBOUND step blocks the draft (record again) instead of asking "Which field is this?" (docs/05 §1) — upgrade: bind picker per UNBOUND step on /teach/[id], then re-run the checker
      if (!s.value || s.value === "UNBOUND") p("no session value matched what was typed or chosen (bind UNBOUND); add the value to the session and record again");
      else if (!known) p(`bind ${s.value} is not a session value name (session.<name>)`);
      else {
        fieldmap[s.value] = {
          label: known.label, role: (s.target?.role ?? "textbox").slice(0, 40), required: true,
          ...(known.validator ? { validator: known.validator } : {}),
        };
      }
    } else if (s.value !== undefined) p(`${s.op} cannot have a bind`);
    if (s.op === zActOp.enum.UPLOAD && !(s.file && isSessionFileName(s.file))) p(`file ${s.file ?? "(none)"} is not a session file name (file.<name>)`);

    const i = at[n];
    const e = i === undefined ? undefined : events[i];
    if (!e) p("no stored snapshot for this step");
    else if (s.target && !ruleMatch(s, snap(e)).el) p(`target ${s.target.role} "${s.target.label.join(" / ")}" is not found (or not unique) on its page`);
  });

  // Every gate page in the trace has a gate step (docs/05 §3).
  const seen = new Set<string>();
  for (const e of events) {
    if (e.type !== "GATE") continue;
    const key = `${e.kind}@${e.page_sig}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!recipe.steps.some((s) => s.gate === e.kind && s.page === e.page_sig))
      problems.push(`Gate ${e.kind} on page ${e.page_sig} has no gate step`);
  }

  // TR3: domains visited = skill domains.
  const hosts = new Set(events.flatMap((e) => (e.type === "NAVIGATE" ? [e.host] : [])));
  for (const d of recipe.domains) if (!hosts.has(d)) problems.push(`Domain ${d} was not visited in the demonstration`);
  for (const h of hosts) if (!recipe.domains.includes(h)) problems.push(`Visited domain ${h} is missing from the recipe`);

  for (const b of recipe.branches ?? []) {
    for (const id of b.steps) if (!ids.has(id)) problems.push(`Branch "${b.when}" names unknown step ${id}`);
  }
  for (const q of recipe.questions) warnings.push(`Step ${q.step_id}: ${q.question}`);

  // Same cross-file rules writeSkillVersion enforces (A-37), so approve cannot fail on them.
  if (!zFieldmap.safeParse(fieldmap).success) problems.push("fieldmap.json is invalid");
  if (!zGates.safeParse(gates).success) problems.push("gates.json is invalid");

  return { ok: problems.length === 0, recipe, fieldmap, gates, problems, warnings };
}

// ── Dry run on the stored snapshots (0 tokens) ─────────────────────────────

/** Per step: rule matcher on the step's stored snapshot, then checkExpect on the next stored snapshot. */
export function dryRun(recipe: Recipe, trace: Trace, aligned: (number | undefined)[]): DryRunStep[] {
  const events = trace.events;
  return recipe.steps.map((s, n) => {
    const base = { stepId: s.id, intent: s.intent };
    if (s.gate != null) return { ...base, result: "gate", detail: `${s.gate}: you do this step` };
    const i = aligned[n];
    const e = i === undefined ? undefined : events[i];
    if (!e) return { ...base, result: "fail", detail: "No stored snapshot for this step" };
    const m = ruleMatch(s, snap(e));
    if (!m.el) return { ...base, result: "fail", detail: m.failure === "ambiguous" ? "Target is ambiguous" : "Target not found" };
    const next = events[i! + 1];
    if (!next) return { ...base, result: "not_checked", detail: `Target found (${m.match}); no later snapshot to check the expect` };
    const c = checkExpect(s, snap(next), fingerprint(snap(e), m.el));
    return c.ok
      ? { ...base, result: "pass", detail: `Target found (${m.match}); expect met` }
      : { ...base, result: "fail", detail: c.detail };
  });
}

// ── Placement: keyword tokens ──────────────────────────────────────────────

const STOP = new Set([
  "the", "and", "for", "with", "from", "into", "this", "that", "your", "fill", "click", "choose", "select", "enter",
  "type", "open", "page", "next", "save", "continue", "button", "field", "details", "new",
]);

/** Lower-case word tokens (≥ 3 chars or with a digit), minus filler words. */
export function keywordTokens(texts: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const t of texts) {
    for (const w of t.toLowerCase().split(/[^a-z0-9-]+/)) {
      if ((w.length >= 3 || /\d/.test(w)) && !STOP.has(w)) out.add(w);
    }
  }
  return out;
}

/** Texts of a recipe that describe what it does: name, intents, target labels. */
export const recipeTexts = (r: Recipe) => [r.name, ...r.steps.flatMap((s) => [s.intent, ...(s.target?.label ?? [])])];
