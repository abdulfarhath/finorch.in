/**
 * Q2 + Q4 (quality mode): the plan / act / check loop's three model calls. Each is ONE call() with ONE ai_usage row (R11),
 * made on the same value-blind page table the explorer gets (R2: session values are tags, page text aimed at the agent
 * is hidden) and, when the extension sent one that passes lib/ai/shot.ts, the masked screenshot.
 *
 *  - qualityPlan   task start: Opus writes 2-8 short lines from the order and the known step labels (words only).
 *  - checkEffect   after a step that changed the page and after the final step: did the intended effect happen? (Opus)
 *  - confirmStep   before a replay step: right page, right target? (Sonnet; a doubt gets lookStep: Opus, the same question)
 *
 * None of these acts, approves a gate, or touches a value. A model that cannot answer (no key, cap, bad output) returns
 * `unsure`: the caller decides (a step check goes on, a final check does not say "Done").
 */
import { AiError, call, explorerTable } from "@orchesh/ai-proxy";
import { zAiPurpose } from "@orchesh/shared";
import type { Snapshot } from "@orchesh/snapshot";
import { z } from "zod";
import type { Tx } from "@orchesh/db";
import { acceptShot } from "../ai/shot";
import { modelFor, type ModelRole } from "../ai/models";
import { sessionValueTags, runTokenCap, QUALITY_TABLE_CHARS } from "./explorer";
import { NO_WEB_NOTES } from "../research/notes";

export interface QCtx { userId: string; runId: string; sessionId?: string | null }

const zPlan = z.object({ steps: z.array(z.string().max(80)).min(1).max(8) });
const zCheck = z.object({ happened: z.enum(["yes", "no", "unsure"]), reason: z.string().max(160) });
const zConfirm = z.object({
  right_page: z.enum(["yes", "no", "unsure"]), right_target: z.enum(["yes", "no", "unsure"]),
  target_id: z.int().min(0).optional(), reason: z.string().max(160),
});
export type Effect = z.infer<typeof zCheck>;
export type Confirm = z.infer<typeof zConfirm> & { /** The model gave no answer (no key, cap, outage, bad output): not a verdict. */ failed?: true };

/** M2: quality calls carry the full table and an image; the run's cap is the proper (quality) one, never the 30k default. */
const callCtx = async (c: QCtx, tx: Tx) => ({ tx, userId: c.userId, runId: c.runId, runTokenCap: await runTokenCap(tx, c.userId), ...(c.sessionId ? { sessionId: c.sessionId } : {}) });
const list = (rows: readonly string[]) => (rows.length ? rows.map((r, i) => `${i + 1}. ${r}`).join("\n") : "(none)");

/** The page as the model reads it in a quality call: the full table with session values as tags, plus a verified screenshot or none. */
async function pageFor(tx: Tx, c: QCtx, snap: Snapshot, rawShot: unknown, epoch?: number) {
  const tags = await sessionValueTags(tx, c.runId);
  const table = explorerTable(snap, tags, undefined, QUALITY_TABLE_CHARS, true);
  const verdict = rawShot ? acceptShot(rawShot, snap, tags, epoch === undefined ? {} : { epoch }) : undefined;
  if (verdict && !verdict.ok) console.warn(`quality: screenshot dropped (${verdict.reason})`);
  return { text: table.text, shot: verdict?.ok ? verdict.shot : undefined };
}

/** Task start: the plan lines. null: no plan (the run goes on without one). `webNotes`: D-research1's block (information only). */
export async function qualityPlan(tx: Tx, c: QCtx, goal: string, known: readonly string[], webNotes: string = NO_WEB_NOTES): Promise<string[] | null> {
  const model = modelFor("plan");
  if (!model) return null; // quality is off
  try {
    const { output } = await call(
      { purpose: zAiPurpose.enum.explore, prompt: "plan", vars: { goal: goal.slice(0, 500), known: list(known.slice(0, 30)), web_notes: webNotes.slice(0, 1500) }, schema: zPlan, model },
      await callCtx(c, tx),
    );
    return output.steps.map((s) => s.trim()).filter(Boolean).slice(0, 8);
  } catch (e) {
    if (e instanceof AiError) return null;
    throw e;
  }
}

/**
 * Did the step's intended effect happen? `intent` = the step's words ("type the message") or, for the final check,
 * what the whole task meant to end with. Never a value. `unsure` also on any model failure.
 */
export async function checkEffect(tx: Tx, c: QCtx, o: { intent: string; snap: Snapshot; done: readonly string[]; shot?: unknown; epoch?: number }): Promise<Effect> {
  const model = modelFor("check");
  if (!model) return { happened: "unsure", reason: "quality off" };
  try {
    const page = await pageFor(tx, c, o.snap, o.shot, o.epoch);
    const { output } = await call(
      { purpose: zAiPurpose.enum.explore, prompt: "check", vars: { intent: o.intent.slice(0, 300), done: list(o.done.slice(-15)), snapshot: page.text }, schema: zCheck,
        model, ...(page.shot ? { images: [{ mediaType: page.shot.mime, data: page.shot.png }] } : {}) },
      await callCtx(c, tx),
    );
    return output;
  } catch (e) {
    if (e instanceof AiError) return { happened: "unsure", reason: e.code };
    throw e;
  }
}

/** Replay: is this the right page and the right target for the saved step? A model failure is `unsure` on both. */
export async function confirmStep(tx: Tx, c: QCtx, o: { step: unknown; snap: Snapshot; shot?: unknown; epoch?: number; role?: Extract<ModelRole, "confirm" | "look"> }): Promise<Confirm> {
  const model = modelFor(o.role ?? "confirm");
  if (!model) return { right_page: "unsure", right_target: "unsure", reason: "quality off", failed: true };
  try {
    const page = await pageFor(tx, c, o.snap, o.shot, o.epoch);
    const { output } = await call(
      { purpose: zAiPurpose.enum.explore, prompt: "confirm", vars: { step: JSON.stringify(o.step).slice(0, 1500), snapshot: page.text }, schema: zConfirm,
        model, ...(page.shot ? { images: [{ mediaType: page.shot.mime, data: page.shot.png }] } : {}) },
      await callCtx(c, tx),
    );
    return output;
  } catch (e) {
    if (e instanceof AiError) return { right_page: "unsure", right_target: "unsure", reason: e.code, failed: true };
    throw e;
  }
}
