"use client";

/**
 * Chat page, right side (core3-c): TOP the live run (plan nodes, progress, time, site, what was just done, recording),
 * BOTTOM the agent graph (FINORCH, the agent, its skill, the helpers) with a pulse along a line when an event flows.
 * Data: GET /api/runs/:id/view (the run page's own poll; RLS-scoped, names only, R2) every 2.5 s while the run is live,
 * plus the agent and saved skills the chat page already loads. No new endpoint.
 */
import { useEffect, useRef, useState } from "react";
import { Check, CircleX, Hand, Loader, MousePointerClick, Type, Circle, ShieldCheck, type LucideIcon } from "lucide-react";
import type { AgentPalette, AvatarState } from "@orchesh/shared";
import { Avatar, SubagentCircle, type HelperName } from "@/components/Avatar";
import type { RunView } from "@/lib/run-view";
import {
  HELPER_KEYS, acronymOf, elapsedText, flowNodes, helperStates, jobState, label as stepLabel, progressOf, pulsesBetween, recording,
  type EdgeId, type FlowNode, type HelperKey, type NodeState,
} from "@/lib/live-panel";

const POLL_MS = 2500;

export interface PanelSkill { subagentId: string; name: string; agentName: string; palette: AgentPalette }

const NODE_ICON: Record<NodeState, LucideIcon> = { done: Check, running: Loader, you: Hand, yes: ShieldCheck, failed: CircleX, later: Circle };
const HELPER_AV: Record<HelperKey, HelperName> = { explorer: "explorer", resolver: "resolver", router: "router", tidy: "recipe-tidy" };
const HELPER_WORD: Record<HelperKey, string> = { explorer: "explorer", resolver: "resolver", router: "router", tidy: "tidy" };
const CHIP: Record<AvatarState, string> = { idle: "idle", working: "running", waiting: "waiting", blocked: "stuck", done: "done" };

/** Polls the run's view while it is live; `pulses` names the graph lines that carry an event since the last read. */
function useRunView(runId: string | null, routedKey: number) {
  const [view, setView] = useState<RunView | null>(null);
  const [pulses, setPulses] = useState<Record<string, number>>({});
  const [gone, setGone] = useState(false);
  const prev = useRef<RunView | null>(null);
  const tick = useRef(0);
  const routed = useRef(routedKey);
  useEffect(() => {
    if (routed.current === routedKey) return;
    const was = routed.current;
    routed.current = routedKey;
    if (!routedKey || routedKey < was) return;
    const n = ++tick.current;
    setPulses((p) => ({ ...p, "f-a": n, "s-router": n }));
  }, [routedKey]);
  useEffect(() => {
    prev.current = null;
    setView(null);
    setGone(false);
    if (!runId) return;
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function read() {
      if (document.hidden) return again(true);
      try {
        const res = await fetch(`/api/runs/${encodeURIComponent(runId!)}/view`, { cache: "no-store", redirect: "error", signal: ac.signal });
        if (!res.ok) { if (!ac.signal.aborted) setGone(true); return; }
        const next = (await res.json()) as RunView;
        const edges = pulsesBetween(prev.current, next);
        prev.current = next;
        setView(next);
        if (edges.length) {
          const n = ++tick.current;
          setPulses((p) => ({ ...p, ...Object.fromEntries(edges.map((e) => [e, n])) }));
        }
        again(next.run.live);
      } catch {
        if (!ac.signal.aborted) again(true);
      }
    }
    function again(go: boolean) {
      if (go && !ac.signal.aborted) timer = setTimeout(read, POLL_MS);
    }
    void read();
    return () => { ac.abort(); clearTimeout(timer); };
  }, [runId]);
  return { view, pulses, gone };
}

export function LivePanel({ runId, title, skills, routedKey, open, id }: {
  runId: string | null; title?: string; skills: PanelSkill[]; routedKey: number; open: boolean; id: string;
}) {
  const { view, pulses, gone } = useRunView(runId, routedKey);
  return (
    <aside id={id} tabIndex={-1} className={`live-panel${open ? " is-open" : ""}`} aria-label="Live run">
      <RunFlow view={runId ? view : null} loading={!!runId && !view && !gone} gone={!!runId && gone} skills={skills} title={title} />
      <AgentGraph view={runId ? view : null} title={title} skills={skills} pulses={pulses} />
    </aside>
  );
}

function RunFlow({ view, loading, gone, skills, title }: { view: RunView | null; loading: boolean; gone: boolean; skills: PanelSkill[]; title?: string }) {
  const [now, setNow] = useState(() => Date.now());
  const live = !!view?.run.live;
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live]);
  if (!view && !loading) {
    return gone
      ? (
        <section className="lp-sec" aria-label="Run flow">
          <h2 className="lp-h">Run</h2>
          <p className="lp-quiet">This run has ended. Its steps are not available here.</p>
        </section>
      )
      : <SavedSkills skills={skills} title={title} />;
  }
  if (!view) {
    return (
      <section className="lp-sec" aria-label="Run flow">
        <h2 className="lp-h">Run</h2>
        <p className="lp-quiet">Reading the run…</p>
      </section>
    );
  }
  const { nodes, hiddenBefore, hiddenAfter } = flowNodes(view);
  const pr = progressOf(view);
  const rec = recording(view);
  const recent = view.steps.filter((s) => s.state === "saved" || s.state === "done").slice(-3).reverse();
  return (
    <section className="lp-sec" aria-label="Run flow">
      <div className="lp-head">
        <h2 className="lp-h">Run</h2>
        {rec.on
          ? <span className="lp-rec"><span className="lp-rec-dot" aria-hidden="true" />recording · {rec.saved} saved</span>
          : <span className="lp-rec is-off">{runWord(view)}</span>}
      </div>
      <div className="lp-meta">
        <span className="lp-site one-line" title={view.site ?? undefined}>{view.site ?? "no site yet"}</span>
        <time className="lp-time" suppressHydrationWarning>{elapsedText(view, now)}</time>
      </div>
      <div className="lp-bar" role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={pr.n ?? undefined} aria-valuenow={pr.n ? Math.min(view.stepsDone, pr.n) : undefined}
        aria-valuetext={pr.n ? `Step ${pr.x} of ${pr.n}` : `Step ${pr.x}`}>
        <span className={`lp-bar-fill${pr.pct === null ? " is-open" : ""}`} style={pr.pct === null ? undefined : { transform: `scaleX(${pr.pct / 100})` }} />
      </div>
      <p className="lp-count">{pr.n ? `Step ${pr.x} of ${pr.n}` : `Step ${pr.x}`}</p>
      {hiddenBefore > 0 && <p className="lp-more">{hiddenBefore} earlier</p>}
      <ol className="lp-steps">
        {nodes.map((n) => <FlowRow key={n.id} n={n} />)}
      </ol>
      {hiddenAfter > 0 && <p className="lp-more">{hiddenAfter} {hiddenAfter === 1 ? "step" : "steps"} left</p>}
      {recent.length > 0 && (
        <div className="lp-feed" aria-live="polite" aria-relevant="additions">
          <h3 className="lp-h2">Just done</h3>
          <ul>
            {recent.map((s) => {
              const Icon = /\b(type|enter|fill|write)\b/i.test(s.intent) ? Type : MousePointerClick;
              const words = stepLabel(s.intent, s.stepId, view.steps.indexOf(s) + 1);
              return <li key={s.stepId}><Icon aria-hidden="true" /><span className="one-line" title={words}>{words}</span></li>;
            })}
          </ul>
        </div>
      )}
      {view.review && view.review.fields.length > 0 && (
        <div className="lp-feed">
          <h3 className="lp-h2">Fields</h3>
          <ul>
            {view.review.fields.slice(0, 6).map((f) => (
              <li key={f.name}><Type aria-hidden="true" /><span className="one-line">{f.label}</span><span className="lp-f">{f.state === "filled" ? "filled" : f.state === "empty" ? "empty" : "check"}</span></li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** Idle chat: the saved skills, grouped by agent (names only). */
function SavedSkills({ skills, title }: { skills: PanelSkill[]; title?: string }) {
  const groups = [...skills.reduce((m, s) => m.set(s.agentName, [...(m.get(s.agentName) ?? []), s]), new Map<string, PanelSkill[]>())];
  groups.sort((a, b) => Number(b[0] === title) - Number(a[0] === title));
  return (
    <section className="lp-sec" aria-label="Saved skills">
      <h2 className="lp-h">Saved skills</h2>
      {groups.length === 0
        ? <p className="lp-quiet">No saved skills yet. The first run you teach becomes one. Its steps show here while it runs.</p>
        : groups.map(([agent, list]) => (
          <div key={agent} className="lp-group">
            <h3 className="lp-h2">{agent}</h3>
            <ul className="lp-skills">
              {list.map((k) => (
                <li key={k.subagentId}><SubagentCircle palette={k.palette} acronym={acronymOf(k.name)} size={24} decorative /><span className="one-line" title={k.name}>{k.name}</span></li>
              ))}
            </ul>
          </div>
        ))}
      <p className="lp-quiet">Send an order and the steps show here while it runs.</p>
    </section>
  );
}

/** One word for the run when it is not recording. */
function runWord(v: RunView): string {
  if (!v.run.live) return v.run.status === "done" ? "done" : v.run.status === "failed" ? "failed" : "ended";
  if (v.run.status === "paused") return "paused";
  if (v.run.status === "waiting_human" || v.run.status === "ready_to_submit") return "waiting for you";
  return v.run.mode === "training" ? "learning" : "replaying";
}

function FlowRow({ n }: { n: FlowNode }) {
  const Icon = NODE_ICON[n.state];
  return (
    <li className={`lp-step is-${n.state}`}>
      <span className="lp-dot" aria-hidden="true"><Icon /></span>
      <span className="lp-step-text">
        <span className="one-line" title={n.label}>{n.label}</span>
        <span className="lp-step-word">{n.word}</span>
      </span>
    </li>
  );
}

/** Node tops in a 0-100 box (x centre, y top). The box grows with the panel; the lines start below a node's chip. */
function layout(count: number, run: boolean, rows: number) {
  const xs = (n: number) => Array.from({ length: n }, (_, i) => ((i + 0.5) / n) * 100);
  const y = run ? { f: 2, a: 27, s: 52, h: 79 } : rows === 3 ? { f: 3, a: 36, s: 69, h: 0 } : { f: 3, a: 52, s: 0, h: 0 };
  return { y, skillX: xs(count), helperX: xs(4) };
}
/** Height of a node (avatar, label, chip) as a share of the box, so a line leaves from under it. */
const BELOW = { chip: 17, plain: 13 };

function AgentGraph({ view, title, skills, pulses }: { view: RunView | null; title?: string; skills: PanelSkill[]; pulses: Record<string, number> }) {
  const run = !!view;
  const mineName = view ? (view.subagent?.agent ?? "Agent") : skills.find((s) => s.agentName === title)?.agentName ?? null;
  const palette: AgentPalette = view?.who ?? skills.find((s) => s.agentName === mineName)?.palette ?? "gst";
  const mine = skills.filter((s) => s.agentName === mineName);
  // Idle with no agent of this chat: FINORCH and the agents that have saved skills.
  const agents = [...new Map(skills.map((s) => [s.agentName, s.palette])).entries()].slice(0, 4);
  const shown: { key: string; name: string; palette: AgentPalette }[] = run
    ? [{ key: "run", name: view!.subagent?.name ?? "new skill", palette }]
    : mine.slice(0, 4).map((s) => ({ key: s.subagentId, name: s.name, palette: s.palette }));
  const noAgent = !run && !mineName;
  const L = layout(Math.max(1, noAgent ? agents.length : shown.length), run, noAgent ? 2 : 3);
  const hs = view ? helperStates(view) : null;
  const job = jobState(view);
  const edges: { id: EdgeId; d: string }[] = [];
  const curve = (x1: number, y1: number, x2: number, y2: number, below: number) => `M${x1} ${y1 + below} C${x1} ${(y1 + below + y2) / 2}, ${x2} ${(y1 + below + y2) / 2}, ${x2} ${y2 - 1}`;
  if (noAgent) {
    if (agents.length) edges.push({ id: "f-a", d: agents.map((_, i) => curve(50, L.y.f, L.skillX[i]!, L.y.a, BELOW.plain)).join(" ") });
  } else {
    edges.push({ id: "f-a", d: curve(50, L.y.f, 50, L.y.a, BELOW.plain) });
    const aBelow = run ? BELOW.chip : BELOW.plain;
    edges.push({ id: "a-s", d: L.skillX.slice(0, shown.length).map((x) => curve(50, L.y.a, x, L.y.s, aBelow)).join(" ") });
    if (run) HELPER_KEYS.forEach((k, i) => edges.push({ id: `s-${k}`, d: curve(L.skillX[0]!, L.y.s, L.helperX[i]!, L.y.h, BELOW.chip) }));
  }
  const nodeSmall = (n: number) => n > 3;
  return (
    <section className={`lp-sec lp-graph${run ? "" : " is-idle"}`} aria-label="Agent graph" style={{ "--pulse": `var(--agent-${palette})` } as React.CSSProperties}>
      <h2 className="lp-h">{run ? "Who is working" : noAgent ? "Your agents" : "Your agent"}</h2>
      <div className="lg-box">
        <svg className="lg-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {edges.map((e) => (
            <g key={e.id}>
              <path d={e.d} className="lg-line" pathLength={100} />
              {pulses[e.id] ? <path key={pulses[e.id]} d={e.d} className="lg-pulse" pathLength={100} /> : null}
            </g>
          ))}
        </svg>
        <Node x={50} y={L.y.f} label="FINORCH"><Avatar role="orchestrator" size={36} decorative /></Node>
        {noAgent
          ? agents.map(([name, pal], i) => (
            <Node key={name} x={L.skillX[i]!} y={L.y.a} label={name} small={nodeSmall(agents.length)}><Avatar role="agent" palette={pal} size={36} agent={name} decorative /></Node>
          ))
          : <Node x={50} y={L.y.a} label={mineName ?? "Agent"} chip={run ? job : undefined}><Avatar role="agent" palette={palette} size={36} working={job === "working"} agent={mineName ?? "Agent"} decorative /></Node>}
        {!noAgent && shown.map((s, i) => (
          <Node key={s.key} x={L.skillX[i]!} y={L.y.s} label={s.name} chip={run ? job : undefined} small={nodeSmall(shown.length)}>
            <SubagentCircle palette={s.palette} acronym={acronymOf(s.name)} size={32} decorative />
          </Node>
        ))}
        {run && HELPER_KEYS.map((k, i) => (
          <Node key={k} x={L.helperX[i]!} y={L.y.h} label={HELPER_WORD[k]} chip={hs![k]} small>
            <Avatar role="helper" glyph={HELPER_AV[k]} size={32} working={hs![k] === "working"} decorative />
          </Node>
        ))}
      </div>
      {noAgent && agents.length === 0 && <p className="lp-quiet">No agent on this chat yet.</p>}
    </section>
  );
}

function Node({ x, y, label, chip, small, children }: { x: number; y: number; label: string; chip?: AvatarState; small?: boolean; children: React.ReactNode }) {
  return (
    <div className={`lg-node${small ? " is-small" : ""}`} style={{ left: `${x}%`, top: `${y}%` }}>
      {children}
      <span className="lg-label one-line" title={label}>{label}</span>
      {chip && <span className={`status-chip lg-chip is-${chip}`}><span className="status-chip-dot" aria-hidden="true" />{CHIP[chip]}</span>}
    </div>
  );
}
