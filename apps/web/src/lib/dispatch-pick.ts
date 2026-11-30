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

/**
 * The router's pick: a saved subagent it runs (loop 9.4), or "new" for a learning start (loop 9.5). null when
 * nothing is picked.
 */
export function dispatchPick(pick: Card | { subagentId: string } | { learn: { taskText?: string; agentId?: string } }, agents: readonly AgentRow[], subagents: readonly SubagentRow[]): DispatchInput | null {
  let agentId: string | undefined;
  let subagentId: string;
  if ("learn" in pick) {
    agentId = str(pick.learn.agentId);
    subagentId = "new";
  } else if (!("t" in pick)) {
    const s = subagents.find((x) => x.id === pick.subagentId);
    if (!s) return null;
    agentId = s.agentId;
    subagentId = s.id;
  } else return null;
  if (agentId && !agents.some((a) => a.id === agentId)) agentId = undefined;
  return {
    agents: agents.map((a) => ({ id: a.id, name: a.name, palette: a.palette })),
    agentId: agentId ?? "",
    subagents: agentId ? subagents.filter((s) => s.agentId === agentId).map((s) => ({ id: s.id, name: s.name })) : [],
    subagentId,
  };
}
