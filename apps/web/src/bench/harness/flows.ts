/**
 * CORE2-0 bench: the owner's flows as reusable steps (what the owner does in the chat and the site tab). Each step is
 * the real path: the chat actions, the real engine, the fake extension on the pages.
 */
import { desc, eq, runs } from "@orchesh/db";
import type { World } from "./world";

export type Run = Awaited<ReturnType<World["allRuns"]>>[number];

export async function lastRun(w: World): Promise<Run | undefined> {
  return (await w.allRuns()).at(-1);
}

export async function runById(w: World, id: string): Promise<Run | undefined> {
  return (await w.db.owner.select().from(runs).where(eq(runs.id, id)).orderBy(desc(runs.createdAt)).limit(1))[0];
}

/** The chat's newest card of a template kind. */
export async function lastCard(w: World, t: string, chatId?: string) {
  return [...(await w.human.cards(chatId))].reverse().find((c) => c.t === t);
}

/**
 * The end of a WhatsApp send in a LEARNING run on 3ee61c1 (D-152): the run stops at "I typed …, check it, then press
 * Send" (field_review); the owner presses Send in WhatsApp and then [I pressed Send].
 */
export async function pressSendAndConfirm(w: World, chatId?: string): Promise<void> {
  const card = await lastCard(w, "field_review", chatId);
  if (!card) throw new Error("bench: no field review card (the run did not stop before Send)");
  await w.human.pressInPage('button[aria-label="Send"]');
  await w.human.action({ type: "field_review_confirm", runId: card.data.runId as string }, chatId ?? w.human.chatId);
}

/**
 * The go-ahead for Send. Learning run (D-152): the owner presses Send in the site, then [I pressed Send]. Replay: the
 * field review is confirmed, then "Click Send?" [Yes] and the extension clicks (D-cc2).
 */
export async function approveSend(w: World, chatId?: string): Promise<void> {
  const run = await lastRun(w);
  if (run?.mode === "training") {
    if (run.status === "ready_to_submit") await pressSendAndConfirm(w, chatId);
    else if (await w.human.button("Yes", chatId)) await w.human.yes(chatId ? { chatId } : {});
    return;
  }
  const review = await lastCard(w, "field_review", chatId);
  if (run?.status === "ready_to_submit" && review?.data.runId === run.id) {
    await w.human.action({ type: "field_review_confirm", runId: run.id }, chatId ?? w.human.chatId);
  }
  if (await w.human.button("Yes", chatId)) await w.human.yes(chatId ? { chatId } : {});
}

/** A WhatsApp order from the chat to the end (Send included). `save`: [Save] on the result card. */
export async function waOrder(w: World, text: string, o: { chatId?: string; save?: boolean | string } = {}): Promise<Run | undefined> {
  await w.human.say(text, o.chatId ? { chatId: o.chatId } : {});
  await approveSend(w, o.chatId);
  if (o.save) await w.human.save(typeof o.save === "string" ? o.save : undefined, o.chatId ? { chatId: o.chatId } : {});
  return lastRun(w);
}

/** A YouTube order from the chat to the end. */
export async function ytOrder(w: World, text: string, o: { chatId?: string; save?: boolean | string } = {}): Promise<Run | undefined> {
  await w.human.say(text, o.chatId ? { chatId: o.chatId } : {});
  if (o.save) await w.human.save(typeof o.save === "string" ? o.save : undefined, o.chatId ? { chatId: o.chatId } : {});
  return lastRun(w);
}

/** Texts typed on a site (search box and message box), in order. */
export const typedOn = (w: World, host: string) => w.typed(host).map((t) => t.text);

/** The saved skill of the newest result card: its subagent (after `save`). */
export async function savedSubagent(w: World): Promise<{ id: string; agentId: string; name: string }> {
  const { subagentOf } = await import("./checks");
  const card = await lastCard(w, "result");
  const s = card?.data.save as { draftSkillId: string } | undefined;
  if (!s) throw new Error("bench: no saved result card");
  return subagentOf(w, s.draftSkillId);
}

/** Starts a saved skill with the skill page's [run] (run_start) and an order text. */
export async function runSkill(w: World, subagentId: string, taskText?: string, o: { approve?: boolean } = {}): Promise<Run | undefined> {
  await w.human.action({ type: "run_start", subagentId, ...(taskText ? { taskText } : {}) });
  if (o.approve) await approveSend(w);
  return lastRun(w);
}
