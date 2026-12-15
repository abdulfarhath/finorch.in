/**
 * zod mirrors of prompts/schemas/explore-act.schema.json and tidy.schema.json (R13: every AI output is checked).
 * shortcut: kept in the engine, not in @orchesh/shared/schemas.ts (another stream owns that file) — upgrade: move
 * both to packages/shared/src/schemas.ts beside zAct.
 */
import { z } from "zod";
import { ENUMS, zExtractFormat } from "@orchesh/shared";

const targetOps = ["CLICK", "TYPE", "SELECT", "CHOOSE", "UPLOAD", "DRAG"] as const;

export const zExploreAct = z
  .strictObject({
    op: z.enum(ENUMS.exploreOp),
    target_id: z.int().min(0).optional(),
    /** Live run 4: DRAG only: the element `target_id` is dropped onto (an id of the same table). */
    to_id: z.int().min(0).optional(),
    value: z.string().regex(/^session\.[a-z0-9_]+$/).optional(),
    option: z.string().max(120).optional(),
    file: z.string().regex(/^file\.[a-z0-9_]+$/).optional(),
    url: z.string().max(500).optional(),
    /**
     * D-choices: `choices` = the option labels the page shows for a fixed choice (a menu, a select, a radio group): the
     * owner gets one button per option. Page text the AI already sees (R3), never a value.
     */
    ask: z.strictObject({
      name: z.string().regex(/^(session|file)\.[a-z0-9_]+$/), label: z.string().max(80),
      choices: z.array(z.string().min(1).max(80)).min(2).max(50).optional(),
    }).optional(),
    gate: z.enum(ENUMS.gateKind).optional(),
    /**
     * EXTRACT only (feature #7): the file format, if named. Not in the explorer's tool schema (kept short: core3-b2 cost
     * rows); the map model reads it from the goal (xlsx by default). Code reads the page data; no model sees it (R2).
     */
    format: zExtractFormat.optional(),
    reason: z.string().max(120),
    plan_step: z.int().min(1).max(8).optional(),
  })
  .superRefine((a, ctx) => {
    const need = (ok: boolean, path: string, message: string) => ok || ctx.addIssue({ code: "custom", path: [path], message });
    if ((targetOps as readonly string[]).includes(a.op)) need(a.target_id !== undefined, "target_id", `${a.op} needs target_id`);
    if (a.op === "TYPE") need(a.value !== undefined, "value", "TYPE needs value");
    if (a.op === "SELECT") need(a.value !== undefined || a.option !== undefined, "value", "SELECT needs value or option");
    if (a.op === "CHOOSE") need(a.value !== undefined, "value", "CHOOSE needs value");
    if (a.op === "UPLOAD") need(a.file !== undefined, "file", "UPLOAD needs file");
    if (a.op === "DRAG") need(a.to_id !== undefined && a.to_id !== a.target_id, "to_id", "DRAG needs to_id, another element than target_id");
    if (a.op === "OPEN") need(a.url !== undefined, "url", "OPEN needs url");
    if (a.op === "ASK") need(a.ask !== undefined, "ask", "ASK needs ask");
    if (a.op === "GATE") need(a.gate !== undefined, "gate", "GATE needs gate");
    // EXTRACT without `format` is xlsx (training.ts): the default keeps the prompt short (core3-b2 cost row).
  });
export type ExploreAct = z.infer<typeof zExploreAct>;

/**
 * D-choices: CHOOSE = pick the option whose label is the value of `value` in a menu, a select or a radio group. It goes
 * to the extension (and into the saved recipe) as a SELECT by value name: the executor opens the control and clicks the
 * matching item by code (apps/extension/src/page/choose.ts); the AI never sees the value (R2).
 */
export function chooseAsSelect(a: ExploreAct): ExploreAct {
  if (a.op !== "CHOOSE") return a;
  const { option: _drop, ...rest } = a;
  void _drop;
  return { ...rest, op: "SELECT" };
}

/** The most acts the explorer may send in one call (CORE3-A2, owner decision: batched safe acts; R7). */
export const MAX_BATCH = 8;

/**
 * CORE3-A2: the explorer's answer is a LIST of acts. A single act object (an older prompt, a model that forgot the
 * list) is read as a list of one, so nothing breaks while both shapes exist.
 */
export const zExploreActs = z.preprocess(
  (v) => (v && typeof v === "object" && !Array.isArray(v) && "op" in v && !("acts" in v) ? { acts: [v] } : v),
  z.strictObject({ acts: z.array(zExploreAct).min(1).max(MAX_BATCH) }),
);
export type ExploreActs = z.infer<typeof zExploreActs>;

export const zTidy = z.strictObject({
  name: z.string().max(40),
  steps: z.array(z.strictObject({ id: z.string().max(64), intent: z.string().max(60), idempotent: z.boolean() })).max(200),
  merge: z.array(z.string().max(64)).max(200),
  keywords: z.array(z.string().max(40)).min(3).max(8),
  /** Shortcut 288: the value names that are facts about the user (not inputs of this task); decides the params' `fact` flag. */
  facts: z.array(z.string().regex(/^session\.[a-z0-9_]+$/)).max(40).default([]),
});
export type Tidy = z.infer<typeof zTidy>;
