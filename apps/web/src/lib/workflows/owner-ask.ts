/**
 * #14 (D-wf1): the owner's one question for a NEW e-mail recipient / webhook URL (or, with free mode off, for every send).
 *
 *  - `postOwnerAsk` (called by the gate in targets.ts): saves a `workflow_asks` row (hashes only) and puts ONE card in the
 *    chat. The card shows the address / URL to the OWNER (second line, like the D-rev13 connector send card); the brain's
 *    view of it (brain/context.ts cardLine) is only the first line, which holds the block's label and no address.
 *  - `answerOwnerAsk` (the card's Yes / No, chat/actions.ts `wf_ask_answer`): pending -> yes / no once (a replayed press
 *    finds no pending row and does nothing). Yes stores "allow" per (workflow, target), No stores "deny". Then every hook
 *    registered with `onOwnerAnswered` runs in the same transaction. The run is resumed by the CALLER (chat/actions.ts
 *    `wf_ask_answer` calls the engine's `retryBlock`), so a Yes continues the block and a No fails it with a note.
 * RLS decides whose it is: another user's ask is "not found" (null). MED-1: one answer also answers every other pending ask of the
 * same workflow that waits on the same question (`also`); the caller resumes each run.
 */
import { and, eq, ne, or, sql, uuidv7, workflowAsks, workflowTargets, type Tx } from "@orchesh/db";
import { EMAIL_HTTP_TERMS as T } from "@orchesh/shared";
import type { TemplateCardValue } from "@/components/templates/parse";
import { appendCard, userSession } from "@/lib/orchestrator-chat";
import type { Target, TargetKind } from "./targets";
import type { BlockResult, WorkflowCtx } from "./types";

export interface AskDeps {
  /** Tests: where the card goes (default: the chat, as an assistant card by code). */
  postCard?: (tx: Tx, userId: string, chatId: string | null, card: TemplateCardValue) => Promise<void>;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const oneLine = (s: string) => s.replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim();

/** Code-built (T6). `fresh` = "a new address" wording (free mode on); else "Send it?" (free mode off asks every time). */
export function ownerAskCard(askId: string, o: { label: string; kind: TargetKind; shows: readonly string[]; fresh: boolean }): TemplateCardValue {
  const label = clip(oneLine(o.label), 60);
  const first = o.kind === "email" ? (o.fresh ? T.emailNew(label) : T.emailAsk(label)) : o.fresh ? T.httpNew(label) : T.httpAsk(label);
  const shown = clip(o.shows.map((s) => oneLine(s)).join(", "), 500);
  const second = o.kind === "email" ? T.to(shown) : T.address(shown);
  return {
    t: "text", v: 1,
    data: {
      markdown: `${first}\n\n${second}`,
      buttons: [
        { label: T.yes, action: { type: "wf_ask_answer", askId, yes: true } },
        { label: T.no, action: { type: "wf_ask_answer", askId, yes: false } },
      ],
    },
  };
}

async function defaultPost(tx: Tx, userId: string, chatId: string | null, card: TemplateCardValue): Promise<void> {
  const chat = chatId ?? (await userSession(tx, userId)).chatId;
  await appendCard(tx, userId, "assistant", card, { chatId: chat ?? undefined, by: "code" });
}

/** Saves the ask (one per run + block) and posts its card. Returns what the engine needs for "waiting for the owner". */
export async function postOwnerAsk(
  tx: Tx, ctx: WorkflowCtx,
  o: { blockId: string; label: string; kind: TargetKind; targets: readonly Target[]; fresh: boolean },
  deps: AskDeps = {},
): Promise<Extract<BlockResult, { kind: "ask_owner" }>> {
  const hashes = o.targets.map((t) => t.hash);
  // D-wf10 (b): a re-post gets a NEW ask id: the old row is deleted (rows linked to it lose the link, ON DELETE SET NULL). An old
  // card's buttons carry the old id, which is never pending again: pressing it answers "closed".
  await tx.delete(workflowAsks).where(and(eq(workflowAsks.workflowRunId, ctx.workflowRunId), eq(workflowAsks.blockId, o.blockId)));
  const [row] = await tx.insert(workflowAsks).values({
    id: uuidv7(), userId: ctx.userId, workflowId: ctx.workflowId, workflowRunId: ctx.workflowRunId, blockId: o.blockId, kind: o.kind, targetHashes: hashes,
  }).returning({ id: workflowAsks.id });
  const askId = row!.id;
  const card = ownerAskCard(askId, { label: o.label, kind: o.kind, shows: o.targets.map((t) => t.show), fresh: o.fresh });
  await (deps.postCard ?? defaultPost)(tx, ctx.userId, ctx.chatId, card);
  return { kind: "ask_owner", askId, note: o.kind === "email" ? "Waiting for you to say yes to a new address." : "Waiting for you to say yes to a new web address." };
}

export interface OwnerAnswer {
  workflowRunId: string; workflowId: string; blockId: string; yes: boolean;
  /** Free mode was off at answer time: this run was NOT answered, its link was cut; resuming it posts its own card. */
  reask?: boolean;
}
/** The answer, and (MED-1) the other runs of the same workflow that waited on the same question: each is resumed by the caller. */
export interface OwnerAnswered extends OwnerAnswer { also: OwnerAnswer[] }
type Hook = (tx: Tx, answer: OwnerAnswer) => Promise<void>;
// On globalThis: server.ts (tsx) and the Next server actions load separate copies of this module (as lib/runs.ts does).
const hookHolder = globalThis as unknown as { finorchWorkflowAnswerHooks?: Set<Hook> };
const hooks: Set<Hook> = (hookHolder.finorchWorkflowAnswerHooks ??= new Set<Hook>());

/**
 * Extra listeners of an answer (tests, a future audit). The run is NOT resumed from here: the chat action calls the engine's
 * `retryBlock` itself after the answer is saved (H1: a hook set up in another module copy was never called in the real server).
 */
export function onOwnerAnswered(fn: Hook): () => void {
  hooks.add(fn);
  return () => { hooks.delete(fn); };
}

/**
 * LOCK ORDER (D-wf10 (c)), the one order everywhere: workflow RUN rows first (ordered by id), ask rows after.
 * stopWorkflowRun / the end of a run lock their run (engine.lockRun) and then update the asks (closeRunAsks); so the answer
 * must also lock the runs of the ask's workflow BEFORE it updates any ask, or a stop and an answer would wait on each other.
 * Locks every open run of the workflow of ask `askId` (own rows only), FOR UPDATE, ordered by id. Takes no ask row.
 */
export async function lockRunsOfAsk(tx: Tx, userId: string, askId: string): Promise<void> {
  await tx.execute(sql`select r.id from workflow_runs r
    where r.user_id = ${userId} and r.status in ('running', 'waiting_owner')
      and r.workflow_id = (select a.workflow_id from workflow_asks a where a.id = ${askId} and a.user_id = ${userId})
    order by r.id for update of r`);
}

/** The Yes / No button's entry: run locks first (see `lockRunsOfAsk`), then `answerOwnerAsk`. */
export async function answerOwnerAskLocked(tx: Tx, userId: string, askId: string, yes: boolean): Promise<OwnerAnswered | null> {
  await lockRunsOfAsk(tx, userId, askId);
  return answerOwnerAsk(tx, userId, askId, yes);
}

/**
 * The owner's Yes / No. Null when the ask is not there for this user (RLS), or already answered (one press only).
 * The answer is saved per (workflow, target) in the same transaction.
 */
export async function answerOwnerAsk(tx: Tx, userId: string, askId: string, yes: boolean): Promise<OwnerAnswered | null> {
  const [ask] = await tx.update(workflowAsks)
    .set({ status: yes ? "yes" : "no", answeredAt: sql`now()`, updatedAt: sql`now()` })
    .where(and(eq(workflowAsks.id, askId), eq(workflowAsks.userId, userId), eq(workflowAsks.status, "pending")))
    .returning();
  if (!ask) return null;
  // L2: with free mode OFF every send asks anyway (D-cc2), so the answer belongs to this run + block only (the ask row): no
  // permanent allow or deny per workflow. With free mode ON the answer is remembered per workflow (allow and deny).
  const { freeMode } = await import("@/lib/policy");
  const remember = await freeMode(tx, userId);
  for (const h of remember ? ask.targetHashes : []) {
    await tx.insert(workflowTargets).values({ id: uuidv7(), userId, workflowId: ask.workflowId, kind: ask.kind, targetHash: h, verdict: yes ? "allow" : "deny" })
      .onConflictDoUpdate({ target: [workflowTargets.workflowId, workflowTargets.kind, workflowTargets.targetHash], set: { verdict: yes ? "allow" : "deny", updatedAt: sql`now()` } });
  }
  // MED-1: the other runs of this workflow waiting on this question get the same answer: the ones linked to this card, and (when
  // the answer is remembered per workflow) any other pending ask whose targets this answer covers. Explicit user_id on top of RLS.
  const covers = sql`${workflowAsks.targetHashes} <@ array[${sql.join(ask.targetHashes.map((h) => sql`${h}`), sql`, `)}]::text[]`;
  const sameQuestion = remember ? and(eq(workflowAsks.kind, ask.kind), covers) : undefined;
  // D-cc2 / D-wf8: free mode is off now, so the answer is for THIS run + block only. A run linked to this card was not asked
  // itself: its link row is dropped and the caller resumes it, which asks it again with a card of its own.
  const unlinked = remember ? [] : await tx.delete(workflowAsks)
    .where(and(eq(workflowAsks.userId, userId), eq(workflowAsks.viaAskId, ask.id), eq(workflowAsks.status, "pending"))).returning();
  const others = remember ? await tx.update(workflowAsks)
    .set({ status: yes ? "yes" : "no", answeredAt: sql`now()`, updatedAt: sql`now()` })
    .where(and(
      eq(workflowAsks.userId, userId), eq(workflowAsks.workflowId, ask.workflowId), eq(workflowAsks.status, "pending"), ne(workflowAsks.id, ask.id),
      or(eq(workflowAsks.viaAskId, ask.id), sameQuestion),
    )).returning() : [];
  const answer: OwnerAnswered = {
    workflowRunId: ask.workflowRunId, workflowId: ask.workflowId, blockId: ask.blockId, yes,
    also: [
      ...others.map((o) => ({ workflowRunId: o.workflowRunId, workflowId: o.workflowId, blockId: o.blockId, yes })),
      ...unlinked.map((o) => ({ workflowRunId: o.workflowRunId, workflowId: o.workflowId, blockId: o.blockId, yes, reask: true })),
    ],
  };
  for (const h of hooks) {
    await h(tx, answer);
    for (const o of answer.also) if (!o.reask) await h(tx, o);
  }
  return answer;
}
