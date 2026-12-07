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
import { and, desc, eq, isNotNull, loadVerifiedSkill, messages, RunError, skills, sql, subagents, type Tx } from "@orchesh/db";
import { EXTEND_TERMS, CONTROL_TERMS } from "@orchesh/shared";
import type { TextData } from "../components/templates/schemas";
import { REPEAT_MAX, type FinishExtendChoice } from "./engine/extend-types";
import { finishExtend } from "./engine/finish";
import { repeatCountOf } from "./engine/repeat";
import { planExtend } from "./engine/extend";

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

/** The live version of a skill (newest approved and signed): its id and, when it verifies, its recipe. */
async function liveRecipe(tx: Tx, subagentId: string) {
  const [live] = await tx.select({ id: skills.id }).from(skills)
    .where(and(eq(skills.subagentId, subagentId), eq(skills.status, "approved"), isNotNull(skills.kmsSignature))).orderBy(desc(skills.version)).limit(1);
  if (!live) return undefined;
  const recipe = await tx.transaction(async (sp) => (await loadVerifiedSkill(sp, live.id)).recipe).catch(() => undefined);
  return recipe ? { id: live.id, recipe } : undefined;
}

/** The id of the skill's live version, or undefined (the extend card keeps it; the press compares). */
export const liveSkillId = async (tx: Tx, subagentId: string) => (await liveRecipe(tx, subagentId))?.id;

/**
 * Read-only: can this skill be extended now? The same rules as engine/extend.ts beginExtend, which refuses AFTER the order's values
 * were read by the model (the refusal then rolls back that ai_usage row, I10). So the press asks here first, before any model call.
 * shortcut: local copy of beginExtend's checks — upgrade: call Y's canExtend when it lands
 */
export async function extendPrecheck(tx: Tx, subagentId: string, count?: number): Promise<{ ok: true; skillId: string } | { ok: false; why: string }> {
  const live = await liveRecipe(tx, subagentId);
  if (!live) return { ok: false, why: "I cannot use that skill: it has no saved version that checks out. Learn the task from scratch." };
  const r = live.recipe;
  if (r.format !== 4) return { ok: false, why: "That skill is saved in an old format. Learn the task from scratch, or just replay it." };
  if (r.repeat) return { ok: false, why: "That skill already repeats. Replay it with the number of times you want." };
  if (count && count > 1 && !planExtend(r.steps, count).body.length) return { ok: false, why: "That skill has no send to repeat. Learn the task from scratch." };
  return { ok: true, skillId: live.id };
}

/** The offer is over: its buttons are hidden (a refusal, or a run started). */
export const closeExtendCard = (tx: Tx, chatId: string, subagentId: string) =>
  tx.execute(sql`update messages set card = jsonb_set(card, '{data,extend,closed}', 'true'::jsonb)
    where chat_id = ${chatId} and card->'data'->'extend'->>'subagentId' = ${subagentId} and card->'data'->'extend'->'closed' is null`);

/**
 * [Use skill + learn the extra], all checks, in order, before any model call: the card is open, its count is valid, the skill can
 * be extended, and the skill is still the version the card was made for. A refusal closes the card (it can never work) and says why.
 */
export async function prepareExtendStart(tx: Tx, chatId: string, subagentId: string): Promise<OfferRead> {
  const read = await readExtendOffer(tx, chatId, subagentId);
  const refuse = async (why: string): Promise<OfferRead> => { await closeExtendCard(tx, chatId, subagentId); return { ok: false, why }; };
  if (!read.ok) return read.why === CONTROL_TERMS.oldQuestion ? read : refuse(read.why);
  const pre = await extendPrecheck(tx, read.offer.subagentId, read.repeatCount);
  if (!pre.ok) return refuse(pre.why);
  if (read.offer.skillId && read.offer.skillId !== pre.skillId) return refuse(EXTEND_TERMS.changed);
  return read;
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
