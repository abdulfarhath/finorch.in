/**
 * Dispatch diagram layout (SPEC-2 §3.2): Orchesh at the top, lines to the agents, the picked agent's
 * subagents fanned out under it, the picked subagent (or a dashed "new" circle) ringed.
 * Pure geometry, shared by the web component and the extension side panel (loop 7.3).
 * Input is ids and names only: never a session value, never order text.
 */
import type { AgentPalette } from "./enums.ts";

export type DispatchAgent = { id: string; name: string; palette: AgentPalette };
export type DispatchSubagent = { id: string; name: string; acronym?: string };

export type DispatchInput = {
  agents: readonly DispatchAgent[];
  agentId: string;
  /** The picked agent's subagents. */
  subagents: readonly DispatchSubagent[];
  /** The picked subagent's id, or "new" when learning starts. */
  subagentId: string;
};

export type DispatchNode = { id: string; x: number; y: number; picked: boolean };
export type DispatchLayout = {
  width: number;
  height: number;
  orchestrator: { x: number; y: number };
  agents: (DispatchNode & { name: string; palette: AgentPalette })[];
  /** Includes a `new` node when learning starts. */
  subagents: (DispatchNode & { name: string; text: string; isNew: boolean })[];
  palette: AgentPalette;
};

export const DISPATCH_MAX_AGENTS = 8;
export const DISPATCH_MAX_SUBAGENTS = 6;
const W = 620;
const H = 430;
const ORCH_Y = 70;
const AGENT_Y = 230;
const SUB_Y = 380;
const SUB_GAP = 60;

/** First `max` items, with the picked one swapped in for the last when it falls outside. */
function keepPicked<T extends { id: string }>(list: readonly T[], id: string, max: number): T[] {
  const head = list.slice(0, max);
  if (head.some((x) => x.id === id)) return head;
  const picked = list.find((x) => x.id === id);
  if (!picked || head.length === 0) return head;
  return [...head.slice(0, max - 1), picked];
}

export function subagentText(s: DispatchSubagent): string {
  return (s.acronym ?? s.name.replace(/[^A-Za-z0-9]/g, "").slice(0, 3)).slice(0, 4).toUpperCase();
}

export function dispatchLayout(input: DispatchInput): DispatchLayout {
  const agents = keepPicked(input.agents, input.agentId, DISPATCH_MAX_AGENTS);
  const n = Math.max(agents.length, 1);
  const placed = agents.map((a, i) => ({
    id: a.id,
    name: a.name,
    palette: a.palette,
    x: Math.round((W * (i + 0.5)) / n),
    y: AGENT_Y,
    picked: a.id === input.agentId,
  }));
  const chosen = placed.find((a) => a.picked);
  const isNew = input.subagentId === "new";
  const subs = keepPicked(input.subagents, input.subagentId, isNew ? DISPATCH_MAX_SUBAGENTS - 1 : DISPATCH_MAX_SUBAGENTS);
  const fan = [
    ...subs.map((s) => ({ id: s.id, name: s.name, text: subagentText(s), isNew: false })),
    ...(isNew ? [{ id: "new", name: "new", text: "new", isNew: true }] : []),
  ];
  // centre the fan under the picked agent, kept inside the drawing
  const span = (fan.length - 1) * SUB_GAP;
  const cx = chosen?.x ?? W / 2;
  const left = Math.min(Math.max(cx - span / 2, 30), W - 30 - span);
  const subagents = fan.map((s, i) => ({ ...s, x: Math.round(left + i * SUB_GAP), y: SUB_Y, picked: s.id === input.subagentId }));
  return { width: W, height: H, orchestrator: { x: W / 2, y: ORCH_Y }, agents: placed, subagents, palette: chosen?.palette ?? "gst" };
}

/** The one screen-reader line: "<agent> agent picked subagent <name>" or "<agent> agent starts learning". */
export function dispatchStatus(input: DispatchInput): string {
  const agent = input.agents.find((a) => a.id === input.agentId)?.name;
  const who = agent ? `${agent} agent` : "Orchesh";
  if (input.subagentId === "new") return `${who} starts learning`;
  const sub = input.subagents.find((s) => s.id === input.subagentId)?.name;
  return sub ? `${who} picked subagent ${sub}` : `${who} starts learning`;
}

/** Curved line from (x1, y1) down to (x2, y2). */
export function dispatchPath(x1: number, y1: number, x2: number, y2: number): string {
  const mid = (y1 + y2) / 2;
  return `M${x1} ${y1}C${x1} ${mid},${x2} ${mid},${x2} ${y2}`;
}
