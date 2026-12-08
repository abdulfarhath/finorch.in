/**
 * M5 D4: before a NEW order starts learning, look for a saved subagent that does the same thing (goal + site, scored
 * by lib/intent-match.ts). Call inside `withRequestUser`: RLS keeps other users' rows out. The order text is compared
 * in code only; the card shows the subagent's name, never a value.
 */
import { and, chatAgentSkill, desc, eq, isNotNull, isNull, runs, skills, subagents, type Tx } from "@orchesh/db";
import type { TemplateCardValue } from "@/components/templates/parse";
import { knownMatch } from "./intent-match";
import { routeOrder, type RouteResult, type RouteSkill } from "./route-order";
import { tokens } from "./orchestrator-keywords";
import { savedSkillHosts } from "./site-check";
import { relearnDue } from "./engine/relearn";
import type { RouteAction, RouteExtra } from "./route-skill-check";
import { EXTEND_TERMS } from "@orchesh/shared";

/** Saved subagents read at most (the saved list is small). */
const MAX_SAVED = 200;
/** Candidates that share a word with the order whose sites are read (a signed skill is verified for each). */
const MAX_NEAR = 5;

export type KnownSubagent = { subagentId: string; agentId: string; name: string; score: number };

/**
 * The user's saved (approved, signed) skills that may fit `order`: those sharing a word with it (top MAX_NEAR), plus
 * `include` (the chat's own skill, CORE2-5 RN-1) even when it shares no word. Each with its sites and agent.
 */
export async function routeCandidates(tx: Tx, order: string, include?: string | null): Promise<RouteSkill[]> {
  const saved = await tx.selectDistinct({
    id: subagents.id, agentId: subagents.agentId, name: subagents.name, examples: subagents.examples, keywords: subagents.keywords,
  }).from(subagents)
    .innerJoin(skills, and(eq(skills.subagentId, subagents.id), eq(skills.status, "approved"), isNotNull(skills.approvedAt), isNotNull(skills.kmsSignature)))
    .where(isNull(subagents.mergedInto))
    .limit(MAX_SAVED);
  if (!saved.length) return [];
  // The order each subagent was learned from: the newest training run of any of its versions.
  const learned = await tx.select({ subagentId: skills.subagentId, goal: runs.goal }).from(runs)
    .innerJoin(skills, eq(skills.id, runs.skillId))
    .where(and(eq(runs.mode, "training"), isNotNull(runs.goal)))
    .orderBy(desc(runs.createdAt)).limit(500);
  const goalOf = new Map<string, string>();
  for (const r of learned) if (r.goal && !goalOf.has(r.subagentId)) goalOf.set(r.subagentId, r.goal);
  const words = new Set(tokens(order));
  const scored = saved
    .map((s) => ({ ...s, goal: goalOf.get(s.id) ?? "" }))
    .map((s) => ({ s, shared: [s.goal, s.name, ...s.examples, ...s.keywords].flatMap(tokens).filter((t) => words.has(t)).length }));
  const near = scored.filter((x) => x.shared > 0).sort((a, b) => b.shared - a.shared).slice(0, MAX_NEAR);
  const own = include ? scored.find((x) => x.s.id === include) : undefined;
  if (own && !near.includes(own)) near.push(own);
  const cands: RouteSkill[] = [];
  for (const { s } of near) {
    if (await relearnDue(tx, s.id)) continue; // CORE2-3 RC-9: 2 replays in a row needed repair: the order learns again
    cands.push({
      subagentId: s.id, agentId: s.agentId, name: s.name, goal: s.goal, examples: s.examples, keywords: s.keywords,
      sites: await savedSkillHosts(tx, s.id),
    });
  }
  return cands;
}

export async function knownSubagent(tx: Tx, order: string): Promise<KnownSubagent | null> {
  const hit = knownMatch(order, await routeCandidates(tx, order));
  return hit ? { subagentId: hit.subagentId, agentId: hit.agentId, name: hit.name, score: hit.score } : null;
}

/**
 * CORE2-5 RN-1 / RN-3: routes an order of `chatId` "known skill first" (lib/route-order.ts): the chat's own skill,
 * else a known skill, else learn (under the chat's agent). Reads the chat (RLS: the caller's own) and the saved skills.
 */
export async function routeChatOrder(
  tx: Tx, chatId: string, order: string, o: { newSite?: boolean } = {},
): Promise<RouteResult & { name?: string; chatAgentId: string | null }> {
  const chat = await chatAgentSkill(tx, chatId);
  const cands = await routeCandidates(tx, order, chat?.subagentId);
  const r = routeOrder(order, chat, cands, o);
  const name = "skillId" in r ? cands.find((c) => c.subagentId === r.skillId)?.name : undefined;
  return { ...r, ...(name ? { name } : {}), chatAgentId: chat?.agentId ?? null };
}

/** "I know this one: <name>." with [run it] (run_start) and [learn again] (teach_start, the learning the router chose). */
export function knownCard(k: KnownSubagent, learn: { taskText: string; agentId?: string; startUrl?: string; orderAction?: RouteAction; repeatCount?: number }, site?: string | null): TemplateCardValue {
  const name = k.name.slice(0, 120);
  // D-rev27 (G): the card names where it runs ("on whatsapp.test"), so the user sees the site before [run it].
  const on = site ? ` on ${site.slice(0, 80)}` : "";
  return {
    t: "text", v: 1,
    data: {
      markdown: `I know this one: **${name}**${on}. Run it, or learn it again.`,
      known: {
        subagentId: k.subagentId, name, taskText: learn.taskText.slice(0, 200),
        ...(learn.agentId ? { agentId: learn.agentId } : {}),
        ...(learn.startUrl ? { startUrl: learn.startUrl } : {}),
        ...(learn.orderAction ? { orderAction: learn.orderAction } : {}), // D-rev28: rides to the run [run it] starts
        ...(learn.repeatCount ? { repeatCount: learn.repeatCount } : {}), // D-fixg
      },
    },
  };
}

/**
 * EXT (lane X): "I know **<skill>**. Your order asks for more: <extra>." with [Use skill + learn the extra] (extend_start),
 * [Learn from scratch] (teach_start) and [Just replay] (run_start). It NEVER starts a run by itself. The card holds the kinds of
 * "more" and the count the model read (already checked by code); extend_start reads them again from the stored card.
 */
export function extendCard(
  k: KnownSubagent,
  o: { taskText: string; agentId?: string; startUrl?: string; orderAction?: RouteAction; extra: readonly RouteExtra[]; repeatCount?: number; skillId?: string },
): TemplateCardValue {
  const name = k.name.slice(0, 120);
  const words = o.extra.map((x) => (x === "repeat" ? EXTEND_TERMS.extra.repeat(o.repeatCount) : EXTEND_TERMS.extra[x]));
  return {
    t: "text", v: 1,
    data: {
      markdown: EXTEND_TERMS.intro(name, words.join(", ") || EXTEND_TERMS.none),
      extend: {
        subagentId: k.subagentId, name, taskText: o.taskText.slice(0, 200), extra: [...o.extra],
        ...(o.agentId ? { agentId: o.agentId } : {}),
        ...(o.startUrl ? { startUrl: o.startUrl } : {}),
        ...(o.orderAction ? { orderAction: o.orderAction } : {}),
        ...(o.repeatCount !== undefined ? { repeatCount: o.repeatCount } : {}),
        ...(o.skillId ? { skillId: o.skillId } : {}),
      },
    },
  };
}
