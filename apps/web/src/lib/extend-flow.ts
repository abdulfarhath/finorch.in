/**
 * EXT (lane X): the two presses of the extend flow, as plain functions of a tx (the chat action calls them).
 *
 *   readExtendOffer  — [Use skill + learn the extra]: the stored extend card of this chat (never the client's words), still open,
 *                      and its count checked by repeatCountOf BEFORE any model call, so a refusal rolls back no ai_usage row (I10).
 *   finishExtendFlow — [Update] / [Save as new skill] / [Don't save]: finishExtend in a savepoint; a RunError (no draft yet, or
 *                      chosen already) is a plain message and changes nothing; the card then shows the choice, with no buttons.
 *
 * Names, counts and ids only (R2).
 */
import { and, desc, eq, messages, RunError, sql, subagents, type Tx } from "@orchesh/db";
import { EXTEND_TERMS, CONTROL_TERMS } from "@orchesh/shared";
import type { TextData } from "../components/templates/schemas";
import { REPEAT_MAX, type FinishExtendChoice } from "./engine/extend-types";
import { finishExtend } from "./engine/finish";
import { repeatCountOf } from "./engine/repeat";

type ExtendOffer = NonNullable<TextData["extend"]>;

export type OfferRead = { ok: true; offer: ExtendOffer; repeatCount?: number } | { ok: false; why: string };

/** The newest extend card of this chat for this skill. A closed one (a run started) is refused; so is a repeat with no valid count. */
export async function readExtendOffer(tx: Tx, chatId: string, subagentId: string): Promise<OfferRead> {
  const [m] = await tx.select({ card: messages.card }).from(messages)
    .where(and(eq(messages.chatId, chatId), sql`${messages.card}->'data'->'extend'->>'subagentId' = ${subagentId}`))
    .orderBy(desc(messages.createdAt)).limit(1);
  const offer = (m?.card as { data?: { extend?: ExtendOffer } } | undefined)?.data?.extend;
  if (!offer || offer.closed) return { ok: false, why: CONTROL_TERMS.oldQuestion };
  if (!offer.extra.includes("repeat")) return { ok: true, offer };
  const c = repeatCountOf(offer.repeatCount === undefined ? undefined : String(offer.repeatCount));
  return c.ok ? { ok: true, offer, repeatCount: c.count } : { ok: false, why: EXTEND_TERMS.askCount(REPEAT_MAX) };
}

export type FinishFlow = { ok: true; status: string } | { ok: false; error: string };

export async function finishExtendFlow(tx: Tx, runId: string, choice: FinishExtendChoice, name: string | undefined, userId: string): Promise<FinishFlow> {
  try {
    // `userId` = the request user (the server session, never the client). Lane Y's finishExtend checks it once it takes it; a variable, not a
    // fresh literal, so this compiles against today's type too (upgrade: none, it already passes it).
    const o = { ...(name ? { name } : {}), userId };
    const r = await tx.transaction((sp) => finishExtend(sp, runId, choice, o));
    const said = r.written ? { choice, name: (await nameOf(tx, r.subagentId)).slice(0, 120), version: r.version } : { choice };
    await tx.update(messages).set({ card: sql`jsonb_set(${messages.card}, '{data,extendResult,decided}', ${JSON.stringify(said)}::jsonb)` })
      .where(sql`${messages.card}->'data'->'extendResult'->>'runId' = ${runId}`);
    const t = EXTEND_TERMS.result.done;
    return { ok: true, status: !r.written ? t.none : r.choice === "update" ? t.update(said.name ?? "") : t.new(said.name ?? "") };
  } catch (e) {
    if (e instanceof RunError) return { ok: false, error: e.message };
    throw e;
  }
}

async function nameOf(tx: Tx, subagentId: string): Promise<string> {
  const [s] = await tx.select({ name: subagents.name }).from(subagents).where(eq(subagents.id, subagentId)).limit(1);
  return s?.name ?? "";
}
