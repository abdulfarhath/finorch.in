/**
 * zod schemas for the skill files beside recipe.json (zRecipe): fieldmap.json and gates.json (docs/05, B6.1).
 * Files hold structure only: bind names, labels, roles, gate kinds. Never a value (R2).
 */
import { z } from "zod";
import { zGateKind } from "./gen/enums.zod.ts";
import type { Recipe } from "./schemas.ts";
import { zAadhaar, zCin, zDin, zEmail, zGstin, zIfsc, zMobile, zPan, zPin, zTan } from "./validators.ts";

/** Validators a fieldmap entry may name. Code runs them on the value at swap-in time; the AI never sees it. */
export const FIELD_VALIDATORS = {
  pan: zPan, gstin: zGstin, ifsc: zIfsc, pin: zPin, mobile: zMobile, email: zEmail,
  tan: zTan, cin: zCin, din: zDin,
  /** 12 digits, Verhoeff check digit last (session.*_aadhaar). */
  aadhaar: zAadhaar,
  /** ISO date, as a date input takes it (date of birth, commencement). */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "invalid date"),
} as const;
export type FieldValidator = keyof typeof FIELD_VALIDATORS;
export const zFieldValidator = z.enum(Object.keys(FIELD_VALIDATORS) as [FieldValidator, ...FieldValidator[]]);

/** Same bind-name shape the AI may return in act() (act.schema.json). */
export const zBindName = z.string().regex(/^session\.[a-z0-9_]+$/);

// fieldmap.json: bind name -> what the field is on the page
export const zFieldmapEntry = z.strictObject({
  label: z.string().max(120),
  role: z.string().max(40),
  required: z.boolean(),
  validator: zFieldValidator.optional(),
});
export const zFieldmap = z.record(zBindName, zFieldmapEntry);
export type Fieldmap = z.infer<typeof zFieldmap>;

// gates.json: every human gate in the recipe and where it happens (R1)
export const zSkillGate = z.strictObject({
  kind: zGateKind,
  where: z.strictObject({ step_id: z.string().regex(/^[a-zA-Z0-9_.-]+$/), page: z.string() }),
});
export const zGates = z.array(zSkillGate);
export type SkillGate = z.infer<typeof zSkillGate>;
export type Gates = z.infer<typeof zGates>;

// ── recipe.branches[].when (docs/04 §6: steps that apply to some clients only) ──
// Grammar: one or more conditions joined by " && "; a condition is `<bind> in [<JSON strings>]` or
// `<bind> not in [<JSON strings>]`, e.g. `session.promoter_count in ["2","3"] && session.promoter2_gender in ["Female"]`.
// Code evaluates it on the run's session values (the value never leaves the server, never reaches the AI, R2/R3).
// Fail closed: a condition on a value that is missing is false, for `in` and `not in` alike, so the step is
// skipped and the human sees the field (or the gate page) instead of code guessing.

export interface WhenCondition { bind: string; not: boolean; values: string[] }

const COND = /^(session\.[a-z0-9_]+) (not in|in) (\[.*\])$/;

/** Parses a `when` string. Throws on anything outside the grammar (writeSkillVersion rejects the recipe). */
export function parseWhen(when: string): WhenCondition[] {
  return when.split(" && ").map((part) => {
    const m = COND.exec(part.trim());
    if (!m || !zBindName.safeParse(m[1]).success) throw new Error(`when: cannot read "${part.trim().slice(0, 80)}"`);
    let values: unknown;
    try { values = JSON.parse(m[3]!); } catch { values = undefined; }
    if (!Array.isArray(values) || !values.length || !values.every((v) => typeof v === "string"))
      throw new Error(`when: "${m[1]}" needs a JSON list of strings`);
    return { bind: m[1]!, not: m[2] === "not in", values: values as string[] };
  });
}

/** Evaluates a `when` string. `valueOf(bind)` reads the session's value (server side); undefined = no value. */
export function evalWhen(when: string, valueOf: (bind: string) => string | undefined): boolean {
  return parseWhen(when).every((c) => {
    const v = valueOf(c.bind);
    if (v === undefined || v === "") return false;
    return c.values.includes(v) !== c.not;
  });
}

/** Bind names a recipe's `when` strings read (the engine loads just these values). */
export const whenBinds = (recipe: Pick<Recipe, "branches">): string[] =>
  [...new Set((recipe.branches ?? []).flatMap((b) => parseWhen(b.when).map((c) => c.bind)))];

/**
 * The steps a run of this recipe goes through for one client: every step not listed in a branch, plus the steps of
 * branches whose `when` is true. Order is kept. A step is listed in at most one branch (zRecipe checks it).
 */
export function activeSteps<S extends { id: string }>(recipe: { steps: S[]; branches?: Recipe["branches"] }, valueOf: (bind: string) => string | undefined): S[] {
  const off = new Set((recipe.branches ?? []).filter((b) => !evalWhen(b.when, valueOf)).flatMap((b) => b.steps));
  return recipe.steps.filter((s) => !off.has(s.id));
}
