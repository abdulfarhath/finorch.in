/**
 * Replay repair notes (FX6.1, F-12; split out of replay-repair.ts for M5 D4 so root `tsx --test` runs them): real
 * changes a replay met, noted while the run goes on and applied as ONE draft new version at the end. Pure: labels,
 * roles, page signatures and gate kinds only, never a value (R2/R3).
 */
import { fileSlotFromLabel, type ValueCheck } from "../file-slot-name";
import type { MemoryRow, RepairNote, SkillContent } from "@orchesh/db";
import { rulesBlock } from "../memory/memory";
import { ENUMS, paramsIn, SESSION_VALUE_RE, zActOp, type Recipe, type RecipeStep } from "@orchesh/shared";
import { diffSnapshots, escapeTags, textHash, type Snapshot } from "@orchesh/snapshot";

const FIELD_ROLES = new Set<string>(["textbox", "combobox", "checkbox", "radio", "file"]);
const CONTROL_ROLES = new Set<string>([...FIELD_ROLES, "button", "tab"]);
/** Gates noted as a new version. LOGIN / CAPTCHA come and go with the portal session, so they are not a change. */
// shortcut: LOGIN and CAPTCHA met at a non-gate step never propose a new version — upgrade: propose them when the same gate shows on two runs in a row
const NOTE_GATES = new Set<string>(ENUMS.gateKind.filter((k) => k !== "LOGIN" && k !== "CAPTCHA"));

const norm = (s: string | undefined) => (s ?? "").toLowerCase().replace(/[\s:*]+/g, " ").trim();

/** A gate kind the saved steps do not have at this step, as a note (or undefined when it is not a change). */
export function gateNote(step: RecipeStep, page: string, kind: string | undefined): RepairNote | undefined {
  if (!kind || step.gate || !NOTE_GATES.has(kind)) return undefined;
  return { kind: "gate", before: step.id, page, gate: kind };
}

/**
 * A field with an error on the page that no saved step targets (the portal added a required field), as a note.
 * Code reads it from the snapshot: field state `error`, or an `error` line right after the field.
 */
export function fieldNote(step: RecipeStep, snap: Snapshot, recipe: Recipe): RepairNote | undefined {
  const known = new Set(recipe.steps.flatMap((s) => s.target?.label.map(norm) ?? []));
  const els = snap.els;
  for (let i = 0; i < els.length; i++) {
    const e = els[i]!;
    if (!FIELD_ROLES.has(e.role) || e.secret || !e.label || known.has(norm(e.label))) continue;
    let err = e.state === "error";
    for (let j = i + 1; !err && j < els.length && !CONTROL_ROLES.has(els[j]!.role); j++) err = els[j]!.role === "error";
    if (err) return { kind: "field", before: step.id, page: snap.page_sig, role: e.role, label: e.label.slice(0, 120) };
  }
  return undefined;
}

/** Roles a repaired target label is saved for: controls; never a list row (`row`: a chat row's label is a person's name). */
const TARGET_ROLES = new Set<string>([...CONTROL_ROLES, "link"]);

/**
 * M5 D4: the AI repair acted on `targetId` for this step; when that element's label is not one of the step's saved
 * labels, a note that puts it in the draft version. None for a secret field, a non-control, an empty label, or a label
 * that is the text of a session value (`valueHashes`, R2: a value never goes into a recipe).
 */
export function targetNote(step: RecipeStep, snap: Snapshot, targetId: number | undefined, valueHashes: ReadonlySet<string>): RepairNote | undefined {
  if (targetId === undefined || !step.target) return undefined;
  const el = snap.els.find((e) => e.id === targetId);
  const label = el?.label?.trim();
  if (!el || !label || el.secret || el.row || !TARGET_ROLES.has(el.role) || valueHashes.has(textHash(label))) return undefined;
  if (step.target.label.some((l) => norm(l) === norm(label))) return undefined;
  return { kind: "target", before: step.id, role: el.role, label: label.slice(0, 120) };
}

/** Adds a note unless the same change is already noted. True = added. */
export function addNote(list: RepairNote[], n: RepairNote): boolean {
  const key = (x: RepairNote) => (x.kind === "gate" ? `g|${x.before}|${x.gate}` : x.kind === "site" ? `s|${x.host}`
    : x.kind === "target" ? `t|${x.before}` : x.kind === "extract_map" ? `e|${x.before}` : `f|${x.page}|${norm(x.label)}`);
  if (list.some((x) => key(x) === key(n))) return false;
  list.push(n);
  return true;
}

const slug = (label: string) => {
  const s = norm(label).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^[^a-z]+/, "").slice(0, 50);
  return s || "field";
};

/** The skill files with every note applied: each new step goes right before the step where it was met. */
export function applyNotes(before: SkillContent, notes: RepairNote[], check: ValueCheck = () => false): SkillContent {
  const recipe = structuredClone(before.recipe);
  const fieldmap = structuredClone(before.fieldmap);
  const gates = structuredClone(before.gates);
  const ids = new Set(recipe.steps.map((s) => s.id));
  const freshId = (base: string) => {
    let n = 1;
    while (ids.has(`${base}-r${n}`)) n++;
    ids.add(`${base}-r${n}`);
    return `${base}-r${n}`;
  };
  const insert = (beforeId: string, s: RecipeStep) => {
    const i = recipe.steps.findIndex((x) => x.id === beforeId);
    // CORE2-3: a format 4 recipe names pages by id (RC-5): a note's page signature becomes the page of its step.
    if (recipe.pages && !Object.hasOwn(recipe.pages, s.page)) s.page = recipe.steps[i]?.page ?? s.page;
    recipe.steps.splice(i < 0 ? recipe.steps.length : i, 0, s);
  };
  for (const n of notes) {
    if (n.kind === "site") {
      if (!recipe.domains.includes(n.host)) recipe.domains.push(n.host);
      continue;
    }
    if (n.kind === "target") {
      const s = recipe.steps.find((x) => x.id === n.before);
      if (s?.target && n.list) {
        // Replay-lists A3: the healed list step: its place in the list (a name only when it is a template of the value).
        const named = paramsIn(n.label).length > 0;
        s.target = { role: n.role, label: [n.label], ...(named ? { name: n.label } : {}), ...(s.target.within ? { within: s.target.within } : {}), list: n.list };
        s.kind = "open_item";
        if (named) s.selectors = [[`aria/${n.label}`], [`text/${n.label}`]];
        else delete s.selectors;
        if (s.post) {
          const { header: _h, title: _t, ...post } = s.post as Record<string, unknown>;
          s.post = { ...post, kind: "open_item" } as NonNullable<RecipeStep["post"]>;
        }
        continue;
      }
      if (s?.target) {
        const old = s.target;
        s.target = { role: n.role, label: [n.label, ...old.label.filter((l) => norm(l) !== norm(n.label))].slice(0, 3) };
        // CORE2-3 (RC-8): a format 4 step's strict name is the healed label; the page's landmark of the old name too.
        if (old.name !== undefined) s.target.name = n.label;
        if (old.within) s.target.within = old.within;
        const page = recipe.pages?.[s.page];
        if (page && old.name !== undefined) {
          page.landmarks = page.landmarks.map((l) => (l.role === old.role && norm(l.name) === norm(old.name) ? { role: n.role, name: n.label } : l));
        }
      }
      continue;
    }
    if (n.kind === "extract_map") {
      // Feature #7: the repaired map (names only) replaces the saved one; the step keeps its id, page and intent.
      const s = recipe.steps.find((x) => x.id === n.before);
      if (s?.extract) s.extract = { map: n.map };
      continue;
    }
    if (n.kind === "gate") {
      const id = freshId(n.before);
      const gate = n.gate as (typeof ENUMS.gateKind)[number];
      const step: RecipeStep = { id, intent: `${gate.toLowerCase()} (you)`, page: n.page, gate, by: "gate" };
      insert(n.before, step);
      gates.push({ kind: gate, where: { step_id: id, page: step.page } });
      continue;
    }
    const id = freshId(n.before);
    const target = { role: n.role, label: [n.label] };
    const intent = `fill ${n.label}`.slice(0, 80);
    if (n.role === "textbox" || n.role === "combobox") {
      let name = `session.${slug(n.label)}`;
      for (let k = 2; Object.hasOwn(fieldmap, name) && fieldmap[name]!.label !== n.label; k++) name = `session.${slug(n.label).slice(0, 47)}_${k}`;
      if (!SESSION_VALUE_RE.test(name)) continue;
      fieldmap[name] ??= { label: n.label, role: n.role, required: true };
      const op = n.role === "combobox" ? zActOp.enum.SELECT : zActOp.enum.TYPE;
      insert(n.before, { id, intent, page: n.page, target, op, value: name, expect: { state: "filled", no_field_error: true }, idempotent: true, by: "you" });
    } else if (n.role === "file") {
      // fix5 L-2: the slot comes from the same safe builder as every other file slot
      insert(n.before, { id, intent, page: n.page, target, op: zActOp.enum.UPLOAD, file: fileSlotFromLabel(n.label, check, recipe.steps.length + 1), expect: { no_field_error: true }, by: "you" });
    } else {
      insert(n.before, { id, intent, page: n.page, target, op: zActOp.enum.CLICK, expect: { no_field_error: true }, by: "you" });
    }
  }
  return { recipe, fieldmap, gates };
}


/**
 * M10 I6 (D-hands3): the resolver's `skill_context` in replay repair: the skill line, then the user's approved rules
 * for the recipe's site and this subagent ("Rules the user taught you:", lib/memory rulesBlock, checked when saved).
 */
export function skillContext(recipe: Pick<Recipe, "name" | "steps">, rules: readonly Pick<MemoryRow, "text">[]): string {
  const head = `Skill: ${recipe.name}. Steps: ${recipe.steps.length}.`;
  const block = rulesBlock(rules);
  return block ? `${head}\n\n${block}` : head;
}

// ── P3a (D-145): few-shots for the AI repair from the user's past successful repairs ────────────────────

/** Few-shots sent to the resolver at most (docs/06 §5). */
const FEWSHOT_MAX = 3;

/**
 * Up to FEWSHOT_MAX lines from past `target` repair notes (the AI repair found a step's target under a new label):
 * this step's own notes first, newest first, one per (step, label). Value-blind: intents, roles, saved labels and the
 * page label the note kept (targetNote already refused a label that is a session value's text). `safe` drops a label
 * the caller's injection guard flags. Labels are tag-escaped (they sit next to the page block). "None." when empty.
 */
export function fewshotsFrom(
  notes: readonly RepairNote[], recipe: Pick<Recipe, "steps">, stepId: string, safe: (label: string) => boolean = () => true,
): string {
  const seen = new Set<string>();
  const lines: { own: boolean; line: string }[] = [];
  for (const n of notes) {
    if (n.kind !== "target") continue;
    const s = recipe.steps.find((x) => x.id === n.before);
    if (!s?.target || !s.op || !safe(n.label) || !safe(s.intent)) continue;
    const k = `${n.before}|${norm(n.label)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const saved = s.target.label.filter((l) => norm(l) !== norm(n.label) && safe(l)).slice(0, 2);
    const q = (t: string) => JSON.stringify(escapeTags(t.slice(0, 80)));
    lines.push({
      own: n.before === stepId,
      line: `- step ${q(s.intent)} wanted a ${s.target.role}${saved.length ? ` labelled ${saved.map(q).join(" or ")}` : ""}; `
        + `the page named it ${q(n.label)} (a ${n.role}); the right act was ${s.op} on that element.`,
    });
  }
  const pick = [...lines.filter((l) => l.own), ...lines.filter((l) => !l.own)].slice(0, FEWSHOT_MAX);
  return pick.length ? pick.map((l) => l.line).join("\n") : "None.";
}

// ── P3c (D-145): failure triage of a replay step (idea: Skyvern script-failure triage; our own code) ───────

export const TRIAGE = ["label_renamed", "field_moved", "new_required_field", "page_gone", "unknown"] as const;
type Triage = (typeof TRIAGE)[number];

const words = (t: string | undefined) => new Set(norm(t).split(/[^a-z0-9]+/).filter((w) => w.length > 1));

/**
 * Why a replay step failed, from the page before the step (`before`), the page after the last try (`after`, the same
 * page when nothing ran) and the resolver failure. Code only, labels and roles only:
 *   page_gone          the step left the page, or the page after is on another URL path with none of the step's labels;
 *   new_required_field a field error after the act, or a field with an error that no saved step targets is new;
 *   field_moved        the saved label is on the page but not where the step expects it (other role, or not matched);
 *   label_renamed      no saved label on the page, but an element of the same role shares a word with one;
 *   unknown            anything else.
 */
export function triageFailure(step: RecipeStep, before: Snapshot, after: Snapshot, failure: string, recipe: Pick<Recipe, "steps">): Triage {
  const role = step.target?.role;
  const labels = (step.target?.label ?? []).filter((l) => !l.startsWith("#") && !new RegExp(`^${role ?? ""} \\d+$`).test(l.trim())).map(norm);
  const delta = diffSnapshots(before, after);
  const same = after.els.filter((e) => !e.secret && labels.includes(norm(e.label)));
  if (failure === "page_left" || (after.url_path !== before.url_path && !same.length)) return "page_gone";
  if (failure === "field_error") return "new_required_field";
  const known = new Set(recipe.steps.flatMap((s) => s.target?.label.map(norm) ?? []));
  const freshError = after.els.some((e, i) => delta.fresh.has(e.id) && FIELD_ROLES.has(e.role) && !e.secret && e.label && !known.has(norm(e.label))
    && (e.state === "error" || after.els[i + 1]?.role === "error"));
  if (freshError) return "new_required_field";
  if (same.some((e) => e.role !== role) || (same.length > 0 && (failure === "no_match" || failure === "ambiguous" || failure === "stale_target" || failure === "expect_failed"))) return "field_moved";
  if (!same.length && labels.length) {
    const want = new Set(labels.flatMap((l) => [...words(l)]));
    if (after.els.some((e) => e.role === role && !e.secret && e.label && [...words(e.label)].some((w) => want.has(w)))) return "label_renamed";
  }
  return "unknown";
}
