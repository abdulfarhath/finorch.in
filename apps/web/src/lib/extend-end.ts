/**
 * EXT (lane X): the end card of an extend run. When such a run is `done` and its draft is ready (`loopState.training.extend.draft`,
 * written by engine/finish.ts endExtend), the chat gets ONE card: what changed (op + value label + target label, never a value, R2),
 * with the button code picks from the diff highlighted (engine/step-diff.ts pickDefault), and [Update <skill>] [Save as new skill]
 * [Don't save] (extend_finish -> finishExtend). Nothing is written as a skill before the owner presses one.
 *
 * Hook: `extendEndHook` is a run-status listener (ws/gateway.ts startGateway), so no engine file is touched.
 */
import { and, chatOfRun, eq, loadVerifiedSkill, messages, runs, sql, withUser, type Tx } from "@orchesh/db";
import { zRecipe } from "@orchesh/shared";
import { dbFor, appDb } from "./db";
import { diffSteps, pickDefault } from "./engine/step-diff";
import { later } from "./later";
import { appendCard } from "./orchestrator-chat";
import type { TemplateCardValue } from "../components/templates/parse";
import type { RunStatus } from "@orchesh/shared";

const ROWS_MAX = 12;

/** The card for an extend run, or null: not an extend run, no draft yet, already chosen, or the card was posted already. */
export async function extendResultCard(tx: Tx, runId: string): Promise<{ chatId: string; card: TemplateCardValue } | null> {
  const [run] = await tx.select({ ls: runs.loopState }).from(runs).where(eq(runs.id, runId)).limit(1);
  const ex = run?.ls.training?.extend;
  if (!ex?.draft || ex.decided) return null;
  const [posted] = await tx.select({ id: messages.id }).from(messages).where(sql`${messages.card}->'data'->'extendResult'->>'runId' = ${runId}`).limit(1);
  if (posted) return null;
  const chatId = await chatOfRun(tx, runId);
  if (!chatId) return null;
  const old = await tx.transaction(async (sp) => (await loadVerifiedSkill(sp, ex.skillId)).recipe);
  const draft = zRecipe.parse(ex.draft.recipe);
  const diff = diffSteps(old.steps, draft.steps, { loop: !!draft.repeat && !old.repeat });
  const rows = diff.rows.slice(0, ROWS_MAX);
  const name = old.name.slice(0, 120);
  return {
    chatId,
    card: {
      t: "text", v: 1,
      data: {
        markdown: `I did the order. Here is what changed in **${name}**:`,
        extendResult: {
          runId, name, kept: diff.kept, rows,
          ...(diff.rows.length > ROWS_MAX ? { more: diff.rows.length - ROWS_MAX } : {}),
          ...(diff.loop ? { loop: true as const } : {}),
          def: pickDefault(diff),
        },
      },
    },
  };
}

/** Posts the end card (once). In the run's owner's own tx (RLS). */
export async function postExtendResult(userId: string, runId: string): Promise<boolean> {
  return withUser(appDb(), userId, async (tx) => {
    const c = await extendResultCard(tx, runId);
    if (!c) return false;
    await appendCard(tx, userId, "assistant", c.card, { by: "code", chatId: c.chatId });
    return true;
  });
}

/** Run-status listener: a run that ended `done` may be an extend run with its draft ready. Never throws. */
export function extendEndHook(runId: string, status: RunStatus): void {
  if (status !== "done") return;
  later("extend end card", async () => {
    const [owner] = await dbFor("JOBS_DATABASE_URL").select({ userId: runs.userId }).from(runs).where(and(eq(runs.id, runId))).limit(1);
    if (owner) await postExtendResult(owner.userId, runId);
  });
}
