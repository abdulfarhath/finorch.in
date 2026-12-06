/**
 * CORE2-5 (SPEC-5 R-6, RN-1..RN-3): "known skill first" routing and skill placement. Pure (no DB, no `@/` imports, no
 * AI call), so root `tsx --test` runs it; the callers read the chat (chats.agent_id / subagent_id) and the saved skills.
 *
 * RN-1: an order routes to the chat's own skill (same intent, new values), else a known skill of the user, else learn.
 * RN-3: so the second matching order in a chat is a replay, not a new learning run.
 * RN-2: a new skill goes under the chat's agent, else the agent of the site, else the user is asked once.
 * The match is the same intent score as "I know this one" (lib/intent-match.ts, goal + site).
 */
import { knownMatch, type IntentCandidate } from "./intent-match";

/** A saved (approved, signed) skill of the user, with the agent it sits under. Code name: subagent. */
export type RouteSkill = IntentCandidate & { agentId: string };
/** The chat's own agent and skill (null: a chat with none, or no chat). */
export type RouteChat = { agentId: string | null; subagentId: string | null } | null;
/** `skillId` = the subagent to replay; `via` = which rule picked it. `learn` = no saved skill fits. */
export type RouteResult =
  | { skillId: string; agentId: string; via: "chat" | "known" }
  | { learn: true; agentId: string | null };

export function routeOrder(order: string, chat: RouteChat, skills: readonly RouteSkill[]): RouteResult {
  const own = chat?.subagentId ? skills.find((s) => s.subagentId === chat.subagentId) : undefined;
  // RN-1 / RN-3: the chat's skill alone first, so another saved skill that also fits never wins over it.
  if (own && knownMatch(order, [own])) return { skillId: own.subagentId, agentId: own.agentId, via: "chat" };
  const hit = knownMatch(order, skills);
  if (hit) return { skillId: hit.subagentId, agentId: hit.agentId, via: "known" };
  return { learn: true, agentId: chat?.agentId ?? null };
}

/**
 * RN-2 placement of a new skill. `siteAgentIds`: the agents of the user's skills on the new skill's sites (one entry per
 * skill). The chat's agent wins; else the one agent the site already uses; else ask once (`ask` = the site agents to
 * offer first, in order, no repeats; empty = offer all agents). Never a word-overlap guess.
 */
export function placeSkill(p: { chatAgentId: string | null; siteAgentIds: readonly string[] }): { agentId: string } | { ask: string[] } {
  if (p.chatAgentId) return { agentId: p.chatAgentId };
  const site = [...new Set(p.siteAgentIds)];
  return site.length === 1 ? { agentId: site[0]! } : { ask: site };
}
