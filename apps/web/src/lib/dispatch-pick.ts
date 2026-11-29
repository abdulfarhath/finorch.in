/**
 * loop 7.2 (SPEC-2 §3.2): the router's pick for an order, as the input of the dispatch diagram. `giveOrder`
 * (`chat/actions.ts`) posts it with each order; Home draws it above the live line.
 * Ids and names only: the order text and the card's other fields are never copied (R2/R3).
 * Pure (no DB, no `@/` imports) so root `tsx --test` runs it.
 */
import type { AgentPalette, DispatchInput } from "@orchesh/shared";

type AgentRow = { id: string; name: string; palette: AgentPalette };
type SubagentRow = { id: string; agentId: string; name: string };
type Card = { t: string; v?: number; data: unknown };

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/** The pick of a reply card: a suggested subagent, or "new" for a teach card. null when the card picks no one. */
export function dispatchPick(card: Card, agents: readonly AgentRow[], subagents: readonly SubagentRow[]): DispatchInput | null {
  const d = (card.data ?? {}) as Record<string, unknown>;
  let agentId: string | undefined;
  let subagentId: string;
  if (card.t === "agent_suggest") {
    const s = subagents.find((x) => x.id === str(d.subagentId));
    if (!s) return null;
    agentId = s.agentId;
    subagentId = s.id;
  } else if (card.t === "teach") {
    agentId = str(d.agentId);
    subagentId = "new";
  } else return null;
  if (agentId && !agents.some((a) => a.id === agentId)) agentId = undefined;
  return {
    agents: agents.map((a) => ({ id: a.id, name: a.name, palette: a.palette })),
    agentId: agentId ?? "",
    subagents: agentId ? subagents.filter((s) => s.agentId === agentId).map((s) => ({ id: s.id, name: s.name })) : [],
    subagentId,
  };
}
