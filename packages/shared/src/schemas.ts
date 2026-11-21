/**
 * zod mirrors of prompts/schemas/*.json. Keep them in step with those files.
 * additionalProperties:false -> z.strictObject. Enums come from gen/enums.zod.ts.
 */
import { z } from "zod";
import { zActOp, zCard, zFieldState, zGateKind, zRuleVerdict } from "./gen/enums.zod.ts";

const level = z.enum(["low", "medium", "high"]);

// act.schema.json
const targetOps: readonly string[] = [zActOp.enum.CLICK, zActOp.enum.TYPE, zActOp.enum.SELECT, zActOp.enum.UPLOAD];
const bindOps: readonly string[] = [zActOp.enum.TYPE, zActOp.enum.SELECT];

export const zAct = z
  .strictObject({
    op: zActOp,
    target_id: z.int().min(0).optional(),
    bind: z.string().regex(/^[a-z_]+(\.[a-z0-9_]+)+$/).optional(),
    file: z.string().regex(/^docs\.[a-z0-9_]+$/).optional(),
    reason: z.string().max(120),
  })
  .superRefine((a, ctx) => {
    if (targetOps.includes(a.op) && a.target_id === undefined)
      ctx.addIssue({ code: "custom", path: ["target_id"], message: `${a.op} needs target_id` });
    if (bindOps.includes(a.op) && a.bind === undefined)
      ctx.addIssue({ code: "custom", path: ["bind"], message: `${a.op} needs bind` });
    if (a.op === zActOp.enum.UPLOAD && a.file === undefined)
      ctx.addIssue({ code: "custom", path: ["file"], message: "UPLOAD needs file" });
  });
export type Act = z.infer<typeof zAct>;

// card.schema.json (orchestrator output)
export const zOrchestratorCard = z.discriminatedUnion("card", [
  z.strictObject({
    card: z.literal(zCard.enum.agent_suggest),
    action: z.enum(["run", "teach"]),
    agent_id: z.string().nullable().optional(),
    subagent_id: z.string().nullable().optional(),
    client_ref: z.string().max(80).nullable().optional(),
    reason: z.string().max(120).optional(),
  }),
  z.strictObject({
    card: z.literal(zCard.enum.text),
    text: z.string().max(400),
  }),
]);
export type OrchestratorCard = z.infer<typeof zOrchestratorCard>;

// recipe.schema.json
const zStepGate = zGateKind.exclude([zGateKind.enum.BLOCKED, zGateKind.enum.MISSING_DATA, zGateKind.enum.PORTAL_DOWN]);

export const zRecipeStep = z
  .strictObject({
    id: z.string().regex(/^[a-zA-Z0-9_.-]+$/),
    intent: z.string().max(80),
    page: z.string(),
    target: z.strictObject({ role: z.string(), label: z.array(z.string()).min(1).max(3) }).optional(),
    op: zActOp.exclude([zActOp.enum.DONE, zActOp.enum.BLOCKED]).optional(),
    bind: z.string().optional(),
    file: z.string().optional(),
    gate: zStepGate.nullable().optional(),
    expect: z
      .strictObject({
        state: zFieldState.optional(),
        no_field_error: z.boolean().optional(),
        next_page: z.string().optional(),
        visible_label: z.string().optional(),
      })
      .optional(),
    idempotent: z.boolean().optional(),
  })
  .superRefine((s, ctx) => {
    // oneOf: exactly one of (gate step) or (action step with op + target + expect)
    const isGate = s.gate != null;
    const isAction = s.op !== undefined && s.target !== undefined && s.expect !== undefined;
    if (isGate === isAction)
      ctx.addIssue({ code: "custom", message: "step must be either a gate step or an op+target+expect step" });
  });
export type RecipeStep = z.infer<typeof zRecipeStep>;

export const zRecipe = z.strictObject({
  name: z.string().max(80),
  domains: z.array(z.string()).min(1),
  steps: z.array(zRecipeStep).min(1),
  branches: z.array(z.strictObject({ when: z.string(), steps: z.array(z.string()) })).optional(),
  questions: z.array(z.strictObject({ step_id: z.string(), question: z.string().max(200) })),
});
export type Recipe = z.infer<typeof zRecipe>;

// legality.schema.json
export const zLegality = z.strictObject({
  domain: z.string(),
  verdicts: z.record(z.string(), zRuleVerdict),
  api_call_allowed: z.boolean(),
  confidence: level,
  excerpts: z.array(z.strictObject({ text: z.string().max(200), location: z.string() })).max(2),
  summary: z.string().max(300),
});
export type Legality = z.infer<typeof zLegality>;

// summary.schema.json
export const zChangeSummary = z.strictObject({
  headline: z.string().max(100),
  changes: z.array(z.string().max(160)),
  risk: level,
});
export type ChangeSummary = z.infer<typeof zChangeSummary>;

// ext-messages.schema.json (no additionalProperties:false there, so unknown keys are stripped, not rejected)
const obj = z.record(z.string(), z.unknown());
export const zExtMessage = z.discriminatedUnion("t", [
  z.object({ t: z.literal("snapshot"), run_id: z.string(), seq: z.int(), snapshot: obj }),
  z.object({ t: z.literal("do"), run_id: z.string(), seq: z.int(), act: obj, value_ttl_ms: z.int().max(30000).optional() }),
  z.object({ t: z.literal("result"), run_id: z.string(), seq: z.int(), ok: z.boolean(), failure: z.string().optional() }),
  z.object({ t: z.literal("gate"), run_id: z.string(), gate: zGateKind }),
  z.object({ t: z.literal("continue"), run_id: z.string() }),
]);
export type ExtMessage = z.infer<typeof zExtMessage>;
