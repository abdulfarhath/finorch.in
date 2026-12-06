/**
 * zod mirrors of prompts/schemas/explore-act.schema.json and tidy.schema.json (R13: every AI output is checked).
 * shortcut: kept in the engine, not in @orchesh/shared/schemas.ts (another stream owns that file) — upgrade: move
 * both to packages/shared/src/schemas.ts beside zAct.
 */
import { z } from "zod";
import { ENUMS } from "@orchesh/shared";

const targetOps = ["CLICK", "TYPE", "SELECT", "UPLOAD"] as const;

export const zExploreAct = z
  .strictObject({
    op: z.enum(ENUMS.exploreOp),
    target_id: z.int().min(0).optional(),
    value: z.string().regex(/^session\.[a-z0-9_]+$/).optional(),
    option: z.string().max(120).optional(),
    file: z.string().regex(/^file\.[a-z0-9_]+$/).optional(),
    url: z.string().max(500).optional(),
    ask: z.strictObject({ name: z.string().regex(/^(session|file)\.[a-z0-9_]+$/), label: z.string().max(80) }).optional(),
    gate: z.enum(ENUMS.gateKind).optional(),
    reason: z.string().max(120),
    plan_step: z.int().min(1).max(8).optional(),
  })
  .superRefine((a, ctx) => {
    const need = (ok: boolean, path: string, message: string) => ok || ctx.addIssue({ code: "custom", path: [path], message });
    if ((targetOps as readonly string[]).includes(a.op)) need(a.target_id !== undefined, "target_id", `${a.op} needs target_id`);
    if (a.op === "TYPE") need(a.value !== undefined, "value", "TYPE needs value");
    if (a.op === "SELECT") need(a.value !== undefined || a.option !== undefined, "value", "SELECT needs value or option");
    if (a.op === "UPLOAD") need(a.file !== undefined, "file", "UPLOAD needs file");
    if (a.op === "OPEN") need(a.url !== undefined, "url", "OPEN needs url");
    if (a.op === "ASK") need(a.ask !== undefined, "ask", "ASK needs ask");
    if (a.op === "GATE") need(a.gate !== undefined, "gate", "GATE needs gate");
  });
export type ExploreAct = z.infer<typeof zExploreAct>;

export const zTidy = z.strictObject({
  name: z.string().max(40),
  steps: z.array(z.strictObject({ id: z.string().max(64), intent: z.string().max(60), idempotent: z.boolean() })).max(200),
  merge: z.array(z.string().max(64)).max(200),
  keywords: z.array(z.string().max(40)).min(3).max(8),
  /** Shortcut 288: the value names that are facts about the user (not inputs of this task); decides the params' `fact` flag. */
  facts: z.array(z.string().regex(/^session\.[a-z0-9_]+$/)).max(40).default([]),
});
export type Tidy = z.infer<typeof zTidy>;
