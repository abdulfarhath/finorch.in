/**
 * loop 9.4 (SPEC-2 §2): what the router does with an order, without agent choice in the chat. A saved subagent
 * (approved + signed skill) that fits runs at once; one that fits but is not saved yet, or none, is a learning start
 * (`learn`, loop 9.5: no `teach` card, D-136); any other card the AI picks passes. The cards `agent_suggest`, `agent_create` and
 * `subagent_pick` are never emitted: several fitting subagents = the best keyword match runs (D-135).
 * Pure (no DB, no `@/` value imports) so root `tsx --test` runs it.
 */
import type { TemplateCardValue } from "@/components/templates/parse";
import { clip, keywordCandidates, keywordRoute, type KeywordCatalog } from "./orchestrator-keywords";

/** Card kinds the router never emits (SPEC-2 §2 "Agent choice in chat"). */
export const REMOVED_KINDS = ["agent_suggest", "agent_create", "subagent_pick"] as const;

export interface RouteCatalog extends KeywordCatalog {
  /** Latest approved + signed skill version per subagent (same filter as createRun). */
  versions: Map<string, number>;
}

/** A learning start for an order no saved subagent does (loop 9.5): the chat starts training after the site check. */
type LearnStart = { taskText: string; agentId?: string; startUrl?: string };

/** Run this saved subagent now, start learning, or post this card. */
export type RoutePick = { run: { subagentId: string; agentId: string } } | { learn: LearnStart } | { card: TemplateCardValue };

const learnStart = (taskText: string, agentId?: string | null, startUrl?: string): RoutePick => ({
  learn: { taskText: clip(taskText, 200), ...(agentId ? { agentId } : {}), ...(startUrl ? { startUrl } : {}) },
});

const runnable = (cat: RouteCatalog, id: string) => cat.subagents.some((s) => s.id === id) && cat.versions.has(id);
const runOf = (cat: RouteCatalog, subagentId: string): RoutePick =>
  ({ run: { subagentId, agentId: cat.subagents.find((s) => s.id === subagentId)!.agentId } });

/** The 0-token route. null = not sure: the AI routes. */
export function keywordPick(cat: RouteCatalog, message: string): RoutePick | null {
  // A signed subagent that matches wins over an unsigned one (a draft, a seeded one with no steps yet): the same
  // order after save runs (A7) instead of learning again.
  const ready = keywordRoute({ agents: cat.agents, subagents: cat.subagents.filter((s) => runnable(cat, s.id)) }, message);
  if (ready) return runOf(cat, ready.s.id);
  const hit = keywordRoute(cat, message);
  if (hit) return runnable(cat, hit.s.id) ? runOf(cat, hit.s.id) : learnStart(message, hit.s.agentId);
  // Several saved ones fit (the old pick list): the best match, first in the list, runs.
  const many = keywordCandidates(cat, message).filter((x) => runnable(cat, x.s.id));
  return many.length >= 2 ? runOf(cat, many[0]!.s.id) : null;
}

/** Text card fields only server code may set (their buttons start or stop runs). */
const CODE_ONLY = ["known", "pick", "otherChat", "doneAsk", "buttons", "list", "extract"]; // #6: the list card is code only; #7: the extract card too

/**
 * The AI's card checked against the catalog (A-40): unknown or not-yet-signed subagents never run; an unknown agent
 * id is dropped; a removed kind becomes a run or a learning start.
 */
export function aiPick(cat: RouteCatalog, c: { t: string; v: number; data: unknown }, order: string, agentId?: string | null): RoutePick {
  const known = (id: string | undefined) => (id && cat.agents.some((a) => a.id === id) ? id : undefined);
  const d = (c.data ?? {}) as { taskText?: string; agentId?: string; subagentId?: string; startUrl?: string; options?: { subagentId: string }[] };
  const task = d.taskText || order;
  if (c.t === "agent_suggest") {
    return d.subagentId && runnable(cat, d.subagentId) ? runOf(cat, d.subagentId) : learnStart(task, known(d.agentId) ?? agentId);
  }
  if (c.t === "subagent_pick") {
    const ok = (d.options ?? []).find((o) => runnable(cat, o.subagentId));
    return ok ? runOf(cat, ok.subagentId) : learnStart(task, agentId);
  }
  if (c.t === "agent_create") return learnStart(task, agentId);
  if (c.t === "teach") return learnStart(task, known(d.agentId) ?? agentId, d.startUrl);
  // M5 D4 / M6 E4: the "I know this one" and the other-chat buttons are code-made only; an AI text card never carries them.
  if (c.t === "text" && c.data && typeof c.data === "object" && CODE_ONLY.some((k) => k in (c.data as object))) {
    const rest = Object.fromEntries(Object.entries(c.data as Record<string, unknown>).filter(([k]) => !CODE_ONLY.includes(k)));
    return { card: { ...c, data: rest } as TemplateCardValue };
  }
  return { card: c as TemplateCardValue };
}
