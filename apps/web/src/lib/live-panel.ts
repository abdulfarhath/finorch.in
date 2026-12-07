/**
 * The chat's right-hand live panel (core3-c): pure rules that turn a RunView (GET /api/runs/:id/view, the same data the
 * run page polls) into the plan nodes, the progress line, the helper states and the pulses of the agent graph.
 * Names and counts only: never a session value (R2, R3).
 */
import type { AvatarState } from "@orchesh/shared";
import type { RunView, StepState } from "./run-view";

export type NodeState = "done" | "running" | "you" | "yes" | "failed" | "later";
export type HelperKey = "explorer" | "resolver" | "router" | "tidy";
export const HELPER_KEYS: readonly HelperKey[] = ["explorer", "resolver", "router", "tidy"];
/** Edge ids of the graph: F = FINORCH, A = agent, S = skill, then a helper. */
export type EdgeId = "f-a" | "a-s" | `s-${HelperKey}`;

/** Gates where the run waits for your Yes (you confirm); every other gate waits for you to act on the site. */
const YES_GATES = new Set(["SUBMIT", "PAYMENT", "EVC"]);
const MAX_SHOWN = 8;

export interface FlowNode { id: string; label: string; state: NodeState; word: string; kind: "click" | "type" | "step" }

export const NODE_WORD: Record<NodeState, string> = {
  done: "done", running: "running", you: "waiting for you", yes: "waiting for your Yes", failed: "failed", later: "later",
};

const MARK: Record<StepState, NodeState> = {
  saved: "done", done: "done", working: "running", your_turn: "you", next: "later", failed: "failed", unfinished: "later",
};

/** Plain step label: the explorer's words with run tags removed, cut to one line. */
function label(text: string): string {
  const raw = text.replace(/\s+/g, " ").trim();
  // A gate kind with no words of its own (SETUP, LOGIN, CAPTCHA): say it is your part.
  const t = /^[A-Z_]{3,}$/.test(raw) ? `Your part: ${raw.toLowerCase().replace(/_/g, " ")}` : raw;
  return t.length > 56 ? `${t.slice(0, 55).trimEnd()}…` : t;
}
function kindOf(text: string): FlowNode["kind"] {
  if (/\b(type|enter|fill|write|input)\b/i.test(text)) return "type";
  if (/\b(click|press|tap|select|open|choose)\b/i.test(text)) return "click";
  return "step";
}

/** The plan as nodes: the steps so far, then dim "later" nodes up to the expected count (at most 8 nodes show). */
export function flowNodes(v: RunView): { nodes: FlowNode[]; hiddenBefore: number; hiddenAfter: number } {
  const nodes: FlowNode[] = v.steps.map((s) => {
    let state = MARK[s.state];
    if (s.state === "your_turn" && s.gate && YES_GATES.has(s.gate)) state = "yes";
    return { id: s.stepId, label: label(s.intent), state, word: NODE_WORD[state], kind: kindOf(s.intent) };
  });
  // Ready to submit: the run waits for your Yes on its last step.
  if (v.run.status === "ready_to_submit" && !nodes.some((n) => n.state === "you" || n.state === "yes")) {
    nodes.push({ id: "yes", label: "Check the fields, then say Yes", state: "yes", word: NODE_WORD.yes, kind: "step" });
  }
  const total = v.stepsExpected ?? 0;
  if (v.run.live) for (let i = nodes.length; i < total && i < nodes.length + 3; i++) nodes.push({ id: `later-${i}`, label: "Next step", state: "later", word: NODE_WORD.later, kind: "step" });
  if (nodes.length <= MAX_SHOWN) return { nodes, hiddenBefore: 0, hiddenAfter: 0 };
  // Keep the newest: the running node stays in view.
  const first = nodes.findIndex((n) => n.state === "running" || n.state === "you" || n.state === "yes");
  const anchor = first < 0 ? nodes.length - 1 : first;
  const from = Math.max(0, Math.min(anchor - 3, nodes.length - MAX_SHOWN));
  return { nodes: nodes.slice(from, from + MAX_SHOWN), hiddenBefore: from, hiddenAfter: nodes.length - from - MAX_SHOWN };
}

export interface Progress { x: number; n: number | null; pct: number | null }
/** "Step x of n": x is the step in hand while the run is live, else the steps done. */
export function progressOf(v: RunView): Progress {
  const done = v.stepsDone;
  const n = v.stepsExpected ?? (v.run.live ? null : Math.max(v.steps.length, done) || null);
  const x = v.run.live ? (n ? Math.min(done + 1, n) : done + 1) : done;
  const pct = n ? Math.max(0, Math.min(100, Math.round(done / n * 100))) : null;
  return { x, n, pct };
}

/** "1:05" / "12:40": elapsed time of the run (to its end, or to `nowMs` while live). */
export function elapsedText(v: RunView, nowMs: number): string {
  const from = Date.parse(v.run.startedAt ?? v.run.createdAt);
  const to = v.run.endedAt ? Date.parse(v.run.endedAt) : nowMs;
  const s = Math.max(0, Math.round((to - from) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Which helper does what, read from the run: the explorer learns steps (training), the resolver repairs, the tidy helper saves. */
export function helperStates(v: RunView): Record<HelperKey, AvatarState> {
  const live = v.run.live;
  const training = v.run.mode === "training";
  const repairing = v.steps.some((s) => s.method === "repair") || v.run.status === "needs_repair";
  const waiting = v.steps.some((s) => s.state === "your_turn") || v.run.status === "waiting_human" || v.run.status === "ready_to_submit";
  const working = v.steps.some((s) => s.state === "working");
  return {
    explorer: !training ? "idle" : live ? (working && !waiting ? "working" : waiting ? "waiting" : "idle") : "done",
    resolver: repairing ? (live && v.run.status === "needs_repair" ? "working" : v.steps.some((s) => s.state === "failed") && live ? "blocked" : "done") : "idle",
    router: live ? "idle" : "done",
    tidy: v.stepsSaved > 0 ? (live ? "working" : "done") : "idle",
  };
}

/** The saved-step count the recording line shows (training only: replay saves nothing new). */
export function recording(v: RunView): { on: boolean; saved: number } {
  return { on: v.run.live && v.run.mode === "training" && v.run.status === "running", saved: v.stepsSaved };
}

/** The agent graph's edges that carry an event between two reads of the run. */
export function pulsesBetween(prev: RunView | null, next: RunView, routed = false): EdgeId[] {
  const out = new Set<EdgeId>();
  if (routed) { out.add("f-a"); out.add("s-router"); }
  if (!prev) return [...out];
  if (prev.run.status !== next.run.status) out.add("f-a");
  if (next.stepsSaved > prev.stepsSaved || next.stepsDone > prev.stepsDone) { out.add("a-s"); out.add("s-tidy"); }
  const before = new Set(prev.steps.map((s) => s.stepId));
  if (next.steps.some((s) => s.state === "working" && !before.has(s.stepId))) { out.add("a-s"); if (next.run.mode === "training") out.add("s-explorer"); }
  const repaired = (v: RunView) => v.steps.filter((s) => s.method === "repair").length;
  if (repaired(next) > repaired(prev)) out.add("s-resolver");
  return [...out];
}

/** Three-letter mark for a skill circle ("Search YouTube" gives "SY"). */
export function acronymOf(name: string): string {
  const w = name.replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter(Boolean);
  const a = w.length > 1 ? w.slice(0, 3).map((x) => x[0]).join("") : (w[0] ?? "").slice(0, 3);
  return a.toUpperCase();
}
