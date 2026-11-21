/**
 * zod schemas for the skill files beside recipe.json (zRecipe): fieldmap.json and gates.json (docs/05, B6.1).
 * Files hold structure only: bind names, labels, roles, gate kinds. Never a value (R2).
 */
import { z } from "zod";
import { zGateKind } from "./gen/enums.zod.ts";
import { zEmail, zGstin, zIfsc, zMobile, zPan, zPin } from "./validators.ts";

/** Validators a fieldmap entry may name. Code runs them on the value at swap-in time; the AI never sees it. */
export const FIELD_VALIDATORS = { pan: zPan, gstin: zGstin, ifsc: zIfsc, pin: zPin, mobile: zMobile, email: zEmail } as const;
export type FieldValidator = keyof typeof FIELD_VALIDATORS;
export const zFieldValidator = z.enum(Object.keys(FIELD_VALIDATORS) as [FieldValidator, ...FieldValidator[]]);

/** Same bind-name shape the AI may return in act() (act.schema.json). */
export const zBindName = z.string().regex(/^[a-z_]+(\.[a-z0-9_]+)+$/);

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
