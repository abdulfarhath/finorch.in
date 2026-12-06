/**
 * CORE2-5 (SPEC-5 R-6, RN-1..RN-3): "known skill first" routing and skill placement. Pure (no DB, no `@/` imports, no
 * AI call), so root `tsx --test` runs it; the callers read the chat (chats.agent_id / subagent_id) and the saved skills.
 *
 * RN-1: an order routes to the chat's own skill (same intent, new values), else a known skill of the user, else learn.
 * RN-3: so the second matching order in a chat is a replay, not a new learning run.
 * RN-2: a new skill goes under the chat's agent, else the agent of the site, else the user is asked once.
 * The match is the same intent score as "I know this one" (lib/intent-match.ts, goal + site).
 */
import { intentScore, KNOWN_MIN, knownMatch, MARGIN, siteVocab, type IntentCandidate } from "./intent-match";

/** A saved (approved, signed) skill of the user, with the agent it sits under. Code name: subagent. */
export type RouteSkill = IntentCandidate & { agentId: string };
/** The chat's own agent and skill (null: a chat with none, or no chat). */
export type RouteChat = { agentId: string | null; subagentId: string | null } | null;
/** `skillId` = the subagent to replay; `via` = which rule picked it. `learn` = no saved skill fits. */
export type RouteResult =
  | { skillId: string; agentId: string; via: "chat" | "known" }
  | { learn: true; agentId: string | null };

/**
 * `newSite` (D-rev20): the order names a site the chat did not work on (chat-turn `newSite`): the chat's skill is
 * skipped. A `known` result is offered with the "I know this one" card by the caller; only `chat` replays at once.
 */
export function routeOrder(order: string, chat: RouteChat, skills: readonly RouteSkill[], o: { newSite?: boolean } = {}): RouteResult {
  const own = chat?.subagentId && !o.newSite ? skills.find((s) => s.subagentId === chat.subagentId) : undefined;
  if (own) {
    // RN-1 / RN-3: the chat's skill first: it wins when it fits (KNOWN_MIN) and no other skill fits better by MARGIN
    // or more (then that one is offered: D-rev20). A site the order names that the skill does not use scores 0.
    const vocab = siteVocab(skills);
    const mine = intentScore(order, own, vocab);
    const other = Math.max(0, ...skills.filter((s) => s !== own).map((s) => intentScore(order, s, vocab)));
    if (mine >= KNOWN_MIN && other - mine < MARGIN) return { skillId: own.subagentId, agentId: own.agentId, via: "chat" };
  }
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

/** The most agents a placement question lists. */
export const ASK_MAX = 6;

/**
 * D-rev20 (review 8), RN-2 ask once: where a new skill's draft waits. Placed at once (`ask` null) under the chat's
 * agent or the one agent of its site. Else the draft waits under the first candidate (the site's agents, else the
 * user's agents) and the result card asks once which agent to keep it under (`ask`; [Save] moves it). `create`: the
 * user has no agent at all (the first one is made); never a new agent per learning run.
 */
export function draftPlacement(o: {
  chatAgentId: string | null; siteAgentIds: readonly string[]; userAgentIds: readonly string[];
}): { agentId: string; ask: string[] | null } | { create: true } {
  const p = placeSkill({ chatAgentId: o.chatAgentId, siteAgentIds: o.siteAgentIds });
  if ("agentId" in p) return { agentId: p.agentId, ask: null };
  const ask = (p.ask.length ? p.ask : [...new Set(o.userAgentIds)]).slice(0, ASK_MAX);
  return ask.length ? { agentId: ask[0]!, ask } : { create: true };
}
