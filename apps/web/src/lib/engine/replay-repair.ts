/**
 * Replay repair outcomes (FX6.1, F-12, TRAINING_LOOP §7).
 *
 *  - A repair with the same intent / value / gate (the resolver found the step's target again, by rules or AI) only
 *    updates the resolver cache: that happens inside @orchesh/resolver (`win` writes the fingerprint). Nothing here.
 *  - A real change (a gate the saved steps do not have, a field the saved steps do not fill) is noted while the run
 *    goes on (the user does that one step, the run finishes on it). At the end of the run the notes become ONE
 *    DRAFT new skill version (`writeSkillVersion`, status draft, never signed by code: R8), with a change summary
 *    (`change-summary.md`, small model, value-free diff) and a `save_subagent` card the user saves and signs.
 *
 * Notes hold labels, roles, page signatures and gate kinds only (never a value, R2/R3).
 */
import { AiError, call } from "@orchesh/ai-proxy";
import { eq, skills, subagents, writeSkillVersion, type RepairNote, type SkillContent, type Tx } from "@orchesh/db";
import { ENUMS, SESSION_VALUE_RE, zActOp, zAiPurpose, zChangeSummary, type Recipe, type RecipeStep } from "@orchesh/shared";
import type { Snapshot } from "@orchesh/snapshot";
import { auditAs } from "../audit";
import { diffText, parseCandidate, pretty } from "../skill-change";
import { saveSubagentCard, writeReplayCard } from "./replay-cards";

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

/** Adds a note unless the same change is already noted. True = added. */
export function addNote(list: RepairNote[], n: RepairNote): boolean {
  const key = (x: RepairNote) => (x.kind === "gate" ? `g|${x.before}|${x.gate}` : x.kind === "site" ? `s|${x.host}` : `f|${x.page}|${norm(x.label)}`);
  if (list.some((x) => key(x) === key(n))) return false;
  list.push(n);
  return true;
}

const slug = (label: string) => {
  const s = norm(label).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^[^a-z]+/, "").slice(0, 50);
  return s || "field";
};

/** The skill files with every note applied: each new step goes right before the step where it was met. */
export function applyNotes(before: SkillContent, notes: RepairNote[]): SkillContent {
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
    recipe.steps.splice(i < 0 ? recipe.steps.length : i, 0, s);
  };
  for (const n of notes) {
    if (n.kind === "site") {
      if (!recipe.domains.includes(n.host)) recipe.domains.push(n.host);
      continue;
    }
    if (n.kind === "gate") {
      const id = freshId(n.before);
      const gate = n.gate as (typeof ENUMS.gateKind)[number];
      insert(n.before, { id, intent: `${gate.toLowerCase()} (you)`, page: n.page, gate, by: "gate" });
      gates.push({ kind: gate, where: { step_id: id, page: n.page } });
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
      insert(n.before, { id, intent, page: n.page, target, op: zActOp.enum.UPLOAD, file: `file.${slug(n.label)}`, expect: { no_field_error: true }, by: "you" });
    } else {
      insert(n.before, { id, intent, page: n.page, target, op: zActOp.enum.CLICK, expect: { no_field_error: true }, by: "you" });
    }
  }
  return { recipe, fieldmap, gates };
}

/**
 * Writes the draft new version for the run's notes and its save_subagent card. Returns the draft id, or null when
 * the changed files fail their checks (logged in the audit, the run still finishes). The change-summary AI call runs
 * only here, on a failure path (A7: an unchanged replay makes no AI call).
 */
export async function draftFromNotes(
  tx: Tx,
  r: { userId: string; runId: string; sessionId: string | null; skillId: string; before: SkillContent; notes: RepairNote[] },
): Promise<string | null> {
  const [s] = await tx.select({ subagentId: skills.subagentId, name: subagents.name, agentId: subagents.agentId })
    .from(skills).innerJoin(subagents, eq(subagents.id, skills.subagentId)).where(eq(skills.id, r.skillId)).limit(1);
  if (!s) return null;
  const after = applyNotes(r.before, r.notes);
  const checked = parseCandidate(pretty(after));
  if ("errors" in checked) {
    await auditAs(tx, { userId: r.userId, actor: "system" }, "skill.repair.draft_failed", r.runId, Object.keys(checked.errors).join(", "));
    return null;
  }
  const content = checked.content;
  let summary = `${r.notes.length} change${r.notes.length === 1 ? "" : "s"} found while replaying. Check the diff, then save and sign.`;
  try {
    const { output } = await call(
      { purpose: zAiPurpose.enum.summary, prompt: "change-summary", vars: { diff: diffText(r.before, content) }, schema: zChangeSummary },
      { tx, userId: r.userId, runId: r.runId },
    );
    summary = [output.headline, ...output.changes].join(" · ");
  } catch (e) {
    if (!(e instanceof AiError)) throw e; // AiError: the code-made summary stays; its ai_usage rows commit (R11)
  }
  const draft = await writeSkillVersion(tx, {
    userId: r.userId, subagentId: s.subagentId,
    files: { "recipe.json": content.recipe, "fieldmap.json": content.fieldmap, "gates.json": content.gates },
  });
  await auditAs(tx, { userId: r.userId, actor: "system" }, "skill.repair.draft", draft.id, `run ${r.runId} · v${draft.version} · ${r.notes.length} change(s)`);
  await writeReplayCard(tx, r.userId, r.sessionId, await saveSubagentCard(tx, r.runId, {
    draftSkillId: draft.id, name: s.name, summary, agentId: s.agentId, recipe: content.recipe,
  }));
  return draft.id;
}
