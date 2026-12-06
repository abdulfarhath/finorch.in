/**
 * Dispatch diagram layout (SPEC-2 §3.2): Orchesh at the top, lines to the agents, the picked agent's
 * subagents fanned out under it, the picked subagent (or a dashed "new" circle) ringed.
 * Pure geometry, shared by the web component and the extension side panel (loop 7.3).
 * Input is ids and names only: never a session value, never order text.
 */
import { z } from "zod";
import type { AgentPalette } from "./enums.ts";
import { zAgentPalette } from "./gen/enums.zod.ts";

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
  const who = agent ? `${agent} agent` : "FINORCH";
  if (input.subagentId === "new") return `${who} starts learning`;
  const sub = input.subagents.find((s) => s.id === input.subagentId)?.name;
  return sub ? `${who} picked subagent ${sub}` : `${who} starts learning`;
}

/** Curved line from (x1, y1) down to (x2, y2). */
export function dispatchPath(x1: number, y1: number, x2: number, y2: number): string {
  const mid = (y1 + y2) / 2;
  return `M${x1} ${y1}C${x1} ${mid},${x2} ${mid},${x2} ${y2}`;
}

/**
 * The pick as it crosses into the extension (app message `start`, loop 7.3). Untrusted there: ids and names only,
 * bounded; the panel draws at most DISPATCH_MAX_* of them anyway.
 */
const zId = z.string().min(1).max(64);
const zName = z.string().max(80);
export const zDispatchInput = z.strictObject({
  agents: z.array(z.strictObject({ id: zId, name: zName, palette: zAgentPalette })).max(50),
  agentId: z.string().max(64),
  subagents: z.array(z.strictObject({ id: zId, name: zName, acronym: z.string().max(8).optional() })).max(100),
  subagentId: z.string().max(64),
});

// ── SVG builder (loop 7.3): one tree of shapes, drawn by React on the web and by plain DOM in the side panel ──

/** One SVG element. `attrs` use the SVG attribute names (`class`, `text-anchor`, `pathLength`, `href`). */
export type DispatchShape = {
  tag: "path" | "image" | "circle" | "text" | "g";
  key: string;
  attrs: Record<string, string | number>;
  text?: string;
  children?: DispatchShape[];
};
/** Where a mascot file lives in each app (`/avatars/...` on the web, `avatars/...` in the extension). */
export type DispatchSrc = (role: "orchestrator" | "agent", palette?: AgentPalette) => string;

const AGENT_PX = 52;
const ORCH_PX = 68;
const SUB_R = 20;

/** The picked agent's colour token. */
export function dispatchColour(palette: AgentPalette): string {
  return `var(--agent-${palette})`;
}

/** The diagram's SVG children; the final state is in the attributes (D-126). Colours are tokens only. */
export function dispatchShapes(input: DispatchInput, src: DispatchSrc): DispatchShape[] {
  const l = dispatchLayout(input);
  const chosen = l.agents.find((a) => a.picked);
  const pick = l.subagents.find((s) => s.picked);
  const colour = dispatchColour(l.palette);
  const o = l.orchestrator;
  const orchBottom = o.y + ORCH_PX / 2;
  const agentTop = (y: number) => y - AGENT_PX / 2;
  const agentBottom = (y: number) => y + AGENT_PX / 2 + 18;
  const out: DispatchShape[] = l.agents.map((a) => ({
    tag: "path",
    key: `f-${a.id}`,
    attrs: { class: "dd-faint", d: dispatchPath(o.x, orchBottom, a.x, agentTop(a.y)) },
  }));
  if (chosen) {
    const d = dispatchPath(o.x, orchBottom, chosen.x, agentTop(chosen.y));
    out.push({ tag: "path", key: "line1", attrs: { class: "dd-line dd-line1", d, stroke: colour, pathLength: 1 } });
    for (const s of l.subagents) {
      const fan = dispatchPath(chosen.x, agentBottom(chosen.y), s.x, s.y - SUB_R - 4);
      out.push({ tag: "path", key: `n-${s.id}`, attrs: { class: "dd-fan", d: fan } });
    }
    if (pick) {
      const d2 = dispatchPath(chosen.x, agentBottom(chosen.y), pick.x, pick.y - SUB_R - 4);
      out.push({ tag: "path", key: "line2", attrs: { class: "dd-line dd-line2", d: d2, stroke: colour, pathLength: 1 } });
    }
  }
  const orchImg: DispatchShape = {
    tag: "image",
    key: "img",
    attrs: { href: src("orchestrator"), x: o.x - ORCH_PX / 2, y: o.y - ORCH_PX / 2, width: ORCH_PX, height: ORCH_PX },
  };
  out.push({ tag: "g", key: "orch", attrs: { class: "dd-orch" }, children: [orchImg] });
  for (const a of l.agents) {
    const img: DispatchShape = {
      tag: "image",
      key: "img",
      attrs: { href: src("agent", a.palette), x: a.x - AGENT_PX / 2, y: agentTop(a.y), width: AGENT_PX, height: AGENT_PX },
    };
    const label: DispatchShape = {
      tag: "text",
      key: "t",
      attrs: { class: "dd-label", x: a.x, y: a.y + AGENT_PX / 2 + 14, "text-anchor": "middle" },
      text: a.name,
    };
    const cls = a.picked ? "dd-agent dd-chosen" : "dd-agent dd-other";
    out.push({ tag: "g", key: `a-${a.id}`, attrs: { class: cls, opacity: a.picked ? 1 : 0.28 }, children: [img, label] });
  }
  for (const s of l.subagents) {
    const circle: DispatchShape = s.isNew
      ? { tag: "circle", key: "c", attrs: { class: "dd-new", cx: s.x, cy: s.y, r: SUB_R, stroke: colour } }
      : { tag: "circle", key: "c", attrs: { cx: s.x, cy: s.y, r: SUB_R, fill: colour } };
    const text: DispatchShape = {
      tag: "text",
      key: "t",
      attrs: { class: s.isNew ? "dd-new-text" : "dd-sub-text", x: s.x, y: s.y + 4, "text-anchor": "middle" },
      text: s.text,
    };
    const cls = s.picked ? "dd-sub dd-subpick" : "dd-sub";
    out.push({ tag: "g", key: `s-${s.id}`, attrs: { class: cls, opacity: s.picked ? 1 : 0.35 }, children: [circle, text] });
  }
  if (pick) out.push({ tag: "circle", key: "ring", attrs: { class: "dd-ring", cx: pick.x, cy: pick.y, r: SUB_R + 5, stroke: colour } });
  return out;
}

/** Every element in the tree, nested ones included. */
export function countShapes(shapes: readonly DispatchShape[]): number {
  return shapes.reduce((n, s) => n + 1 + countShapes(s.children ?? []), 0);
}
