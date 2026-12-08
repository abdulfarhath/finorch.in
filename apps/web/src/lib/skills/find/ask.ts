/**
 * FIND layer 4: the chat card "Use <skill>? [Yes] [Other skill] [Learn new]", asked when layer 3 is unsure or two skills
 * fit about the same (also in free mode: the owner chose to be asked). The card holds ids and names only; the order text
 * stays on the server in the stored card. A press sends the choice and, for [Other skill], the picked id; the server checks the
 * id against the card's own list and the user's saved skills (RLS) before anything runs. The answer is written to
 * order_phrasings by the run that follows (startSubagentRun -> notePhrasing), so the same phrasing never asks again.
 */
import { and, eq, isNotNull, isNull, messages, skills, sql, subagents, type Tx } from "@orchesh/db";
import { FIND_TERMS } from "@orchesh/shared";
import type { TemplateCardValue } from "@/components/templates/parse";
import type { RouteAction, RouteExtra, RouteFit, RouteSkillEntry } from "../../route-skill-check";

/** Skills listed under [Other skill] at most. */
export const OTHERS_MAX = 12;

export type PickOffer = {
  subagentId: string;
  name: string;
  taskText: string;
  others: { subagentId: string; name: string }[];
  agentId?: string;
  startUrl?: string;
  orderAction?: RouteAction;
  /** Round 2: how the order fits the candidate (the model's reading, checked by code), kept so [Yes] behaves as the known card does. */
  fit?: "extends";
  extra?: RouteExtra[];
  repeatCount?: number;
};

export function askCard(
  a: { candidate: RouteSkillEntry; second?: RouteSkillEntry; list: readonly RouteSkillEntry[] },
  o: { taskText: string; agentId?: string; startUrl?: string; orderAction?: RouteAction; fit?: RouteFit; extra?: RouteExtra[]; repeatCount?: number; site?: string | null },
): TemplateCardValue {
  const name = a.candidate.name.slice(0, 120);
  // The runner-up first, then the rest in the list's order; never the candidate.
  const rest = [...(a.second ? [a.second] : []), ...a.list.filter((s) => s.id !== a.candidate.id && s.id !== a.second?.id)];
  const offer = {
    subagentId: a.candidate.id, name, taskText: o.taskText.slice(0, 200),
    others: rest.slice(0, OTHERS_MAX).map((s) => ({ subagentId: s.id, name: s.name.slice(0, 120) })),
    ...(o.agentId ? { agentId: o.agentId } : {}),
    ...(o.startUrl ? { startUrl: o.startUrl } : {}),
    ...(o.orderAction ? { orderAction: o.orderAction } : {}),
    ...(o.fit === "extends" ? { fit: "extends" as const, extra: (o.extra ?? []).slice(0, 3) } : {}),
    ...(o.repeatCount !== undefined && o.repeatCount >= 1 ? { repeatCount: o.repeatCount } : {}),
  };
  // The site the skill would run on (as the known card says "on <site>"): the order's own site, else the candidate's first.
  const site = (o.site ?? a.candidate.sites[0] ?? "").slice(0, 80);
  return { t: "text", v: 1, data: { markdown: FIND_TERMS.ask(name, site || null), pick: offer } };
}

export type PickChoice = { choice: "yes" | "other" | "new"; subagentId?: string };
export type PickResolved =
  | { ok: true; run: string | null; offer: { taskText: string; agentId?: string; startUrl?: string; orderAction?: RouteAction; subagentId: string; fit?: "extends"; extra?: RouteExtra[]; repeatCount?: number } }
  | { ok: false; why: "closed" | "gone" };

/**
 * Reads the stored card (row-locked), checks the choice against it. It does not close the card: the run that starts does. `run` = the saved skill to run, null for [Learn new]. Everything comes from the stored card; only the choice and, for
 * [Other skill], one id come from the client, and that id must be one of the card's own list.
 */
export async function resolvePick(tx: Tx, chatId: string, messageId: string, c: PickChoice): Promise<PickResolved> {
  const [m] = await tx.select({ card: messages.card }).from(messages).where(and(eq(messages.id, messageId), eq(messages.chatId, chatId))).for("update").limit(1);
  const k = (m?.card as { data?: { pick?: PickOffer & { closed?: boolean } } } | undefined)?.data?.pick;
  if (!k) return { ok: false, why: "gone" };
  if (k.closed) return { ok: false, why: "closed" };
  const target = c.choice === "yes" ? k.subagentId : c.choice === "other" ? (k.others.some((x) => x.subagentId === c.subagentId) ? c.subagentId : undefined) : null;
  if (target === undefined) return { ok: false, why: "gone" };
  if (target !== null && !(await isSaved(tx, target))) return { ok: false, why: "gone" };
  // The card is NOT closed here: a start that is refused (a site rule, a run already open, a skill due for re-learning) leaves the
  // question open. The start itself closes it (closeKnownCards -> closePickCards), as it closes the known card.
  return { ok: true, run: target, offer: { taskText: k.taskText, subagentId: k.subagentId, ...(k.agentId ? { agentId: k.agentId } : {}), ...(k.startUrl ? { startUrl: k.startUrl } : {}), ...(k.orderAction ? { orderAction: k.orderAction } : {}), ...(k.fit ? { fit: k.fit, extra: k.extra ?? [] } : {}), ...(k.repeatCount !== undefined ? { repeatCount: k.repeatCount } : {}) } };
}

/** A saved (approved, signed) skill of the caller (RLS) that is not merged away. */
async function isSaved(tx: Tx, subagentId: string): Promise<boolean> {
  const [r] = await tx.select({ id: subagents.id }).from(subagents)
    .innerJoin(skills, and(eq(skills.subagentId, subagents.id), eq(skills.status, "approved"), isNotNull(skills.kmsSignature)))
    .where(and(eq(subagents.id, subagentId), isNull(subagents.mergedInto))).limit(1);
  return !!r;
}

/** A new run in the chat ends the question (as the known card). */
export async function closePickCards(tx: Tx, chatId: string): Promise<void> {
  await tx.execute(sql`update messages set card = jsonb_set(card, '{data,pick,closed}', 'true'::jsonb)
    where chat_id = ${chatId} and card->'data'->'pick' is not null and card->'data'->'pick'->'closed' is null`);
}
