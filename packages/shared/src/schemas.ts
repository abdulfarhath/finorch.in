/**
 * zod mirrors of prompts/schemas/*.json. Keep them in step with those files.
 * additionalProperties:false -> z.strictObject. Enums come from gen/enums.zod.ts.
 */
import { z } from "zod";
import { zActOp, zFeedbackReason, zFeedbackVote, zFieldState, zGateKind, zRuleVerdict, zStepBy } from "./gen/enums.zod.ts";
import { zCard } from "./legacy-enums.ts";
import { parseWhen } from "./skill-files.ts";

const level = z.enum(["low", "medium", "high"]);

// act.schema.json
const targetOps: readonly string[] = [zActOp.enum.CLICK, zActOp.enum.TYPE, zActOp.enum.SELECT, zActOp.enum.UPLOAD];
const bindOps: readonly string[] = [zActOp.enum.TYPE, zActOp.enum.SELECT];

export const zAct = z
  .strictObject({
    op: zActOp,
    target_id: z.int().min(0).optional(),
    bind: z.string().regex(/^session\.[a-z0-9_]+$/).optional(),
    file: z.string().regex(/^file\.[a-z0-9_]+$/).optional(),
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
const zStepGate = zGateKind;

export const zRecipeStep = z
  .strictObject({
    id: z.string().regex(/^[a-zA-Z0-9_.-]+$/),
    intent: z.string().max(80),
    page: z.string(),
    target: z.strictObject({ role: z.string(), label: z.array(z.string()).min(1).max(3) }).optional(),
    op: zActOp.exclude([zActOp.enum.DONE, zActOp.enum.BLOCKED]).optional(),
    file: z.string().regex(/^file\.[a-z0-9_]+$/).optional(),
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
    // v3 (TRAINING_LOOP §3): the session value name this step types or chooses; UNBOUND = not matched yet.
    value: z.string().regex(/^(session\.[a-z0-9_]+|UNBOUND)$/).optional(),
    by: zStepBy.optional(),
    option: z.string().optional(),
  })
  .superRefine((s, ctx) => {
    // oneOf: exactly one of (gate step) or (action step with op + target + expect)
    const isGate = s.gate != null;
    const isAction = s.op !== undefined && s.target !== undefined && s.expect !== undefined;
    if (isGate === isAction)
      ctx.addIssue({ code: "custom", message: "step must be either a gate step or an op+target+expect step" });
  });
export type RecipeStep = z.infer<typeof zRecipeStep>;

export const zRecipe = z
  .strictObject({
    name: z.string().max(80),
    domains: z.array(z.string()).min(1),
    steps: z.array(zRecipeStep).min(1),
    branches: z.array(z.strictObject({ when: z.string(), steps: z.array(z.string()) })).optional(),
    questions: z.array(z.strictObject({ step_id: z.string(), question: z.string().max(200) })),
  })
  .superRefine((r, ctx) => {
    // Code-side checks beyond recipe.schema.json: `when` follows the grammar code evaluates (skill-files.ts),
    // and every branch step is a step of the recipe, in one branch only.
    const ids = new Set(r.steps.map((s) => s.id));
    const seen = new Set<string>();
    (r.branches ?? []).forEach((b, i) => {
      try { parseWhen(b.when); } catch (e) {
        ctx.addIssue({ code: "custom", path: ["branches", i, "when"], message: e instanceof Error ? e.message : "bad when" });
      }
      for (const id of b.steps) {
        if (!ids.has(id)) ctx.addIssue({ code: "custom", path: ["branches", i, "steps"], message: `${id} is not a step` });
        if (seen.has(id)) ctx.addIssue({ code: "custom", path: ["branches", i, "steps"], message: `${id} is in two branches` });
        seen.add(id);
      }
    });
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

// ext-messages.schema.json: the v3 frame validator is ext-protocol.ts (zClientFrame / zServerFrame).

// Teach trace (B5.8): extension recorder -> `POST /api/extension/teach/:sessionId/trace` (B6.2 validates with
// the same schemas). No JSON schema file: these are the source. Value-blind: element ids, bind names, roles,
// labels and states only; never a typed value or its hash (R2, R3).
const zHash = z.string().regex(/^[0-9a-f]{16}$/); // fnv64() output
const zBindName = z.string().regex(/^session\.[a-z0-9_]+$/); // same as zAct.bind
const zShortText = z.string().max(200);

/** Snapshot roles (`Role` in @orchesh/snapshot; the recorder checks the two stay equal). */
export const zTraceRole = z.enum([
  "textbox", "combobox", "checkbox", "radio", "file", "button", "tab", "link", "heading", "error", "text",
]);

/** Value-blind snapshot as it travels in a trace. `text_hashes` is always empty: traces go to S3 and the AI. */
const zTraceSnapshot = z.strictObject({
  page_sig: zHash,
  url_path: z.string().max(2048),
  els: z
    .array(
      z.strictObject({
        id: z.int().min(0),
        role: zTraceRole,
        label: zShortText.optional(),
        shape: z.strictObject({ len: z.int().min(0), digits: z.boolean() }).optional(),
        state: zFieldState.optional(),
        secret: z.literal(true).optional(),
        opts: z.int().min(0).optional(),
        options: z.array(zShortText).max(2000).optional(),
        selected: zShortText.optional(),
        /** Stable site-written id of a control with no label (@orchesh/snapshot `SnapEl.key`, D-150). */
        key: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
        /** A list / grid row shown as a button (@orchesh/snapshot `SnapEl.row`), same as engine/frames.ts (M3 C3). */
        row: z.literal(true).optional(),
      }),
    )
    .max(5000),
  text_hashes: z.array(zHash).max(0),
});

const traceBase = { page_sig: zHash, snapshot: zTraceSnapshot };
const traceTarget = z.int().min(0);
/** TYPE and unmatched SELECT: one bind name, or `bind: null` + `unmatched: true` (side panel asks the user). */
const bindMatch = { bind: zBindName.nullable().optional(), unmatched: z.literal(true).optional() };

export const zTraceEvent = z
  .discriminatedUnion("type", [
    z.strictObject({ type: z.literal("NAVIGATE"), host: z.string().regex(/^[a-z0-9.-]{1,253}(:\d{1,5})?$/), ...traceBase }),
    z.strictObject({ type: z.literal(zActOp.enum.CLICK), target: traceTarget, ...traceBase }),
    z.strictObject({ type: z.literal(zActOp.enum.TYPE), target: traceTarget, ...bindMatch, ...traceBase }),
    z.strictObject({ type: z.literal(zActOp.enum.SELECT), target: traceTarget, option: zShortText.optional(), ...bindMatch, ...traceBase }),
    z.strictObject({ type: z.literal(zActOp.enum.UPLOAD), target: traceTarget, file_selected: z.literal(true), ...traceBase }),
    /** TR2: the user did a gate here; what happened inside it is not recorded. */
    z.strictObject({ type: z.literal("GATE"), kind: zGateKind, ...traceBase }),
  ])
  .refine((e) => {
    if (e.type !== zActOp.enum.TYPE && e.type !== zActOp.enum.SELECT) return true;
    if (e.type === zActOp.enum.SELECT && e.option !== undefined) return e.bind === undefined && e.unmatched === undefined;
    return typeof e.bind === "string" ? e.unmatched === undefined : e.bind === null && e.unmatched === true;
  }, "bind xor unmatched (SELECT: option xor bind)");
export type TraceEvent = z.infer<typeof zTraceEvent>;

/** Upload body for `POST /api/extension/teach/:sessionId/trace`. */
export const zTrace = z.strictObject({ events: z.array(zTraceEvent).min(1).max(5000) });
export type Trace = z.infer<typeof zTrace>;

/** Bind hashes for the local bind match: hash = fnv64(salt + normalised session value), see the extension recorder. */
export const zBinds = z.array(z.strictObject({ bind: zBindName, hash: zHash })).max(1000);
export type Binds = z.infer<typeof zBinds>;

/**
 * loop 8.5: thumbs up/down on the `result` card. Ids and fixed codes only, never free text, never sent to the AI.
 * A reason goes only with a thumbs down.
 */
export const zRunFeedback = z
  .strictObject({ runId: z.uuid(), vote: zFeedbackVote, reason: zFeedbackReason.optional() })
  .refine((f) => f.vote === "down" || f.reason === undefined, { message: "A reason goes only with a thumbs down." });
export type RunFeedback = z.infer<typeof zRunFeedback>;
