/** @jsxRuntime automatic */
import { createElement, type ReactNode } from "react";
import {
  dispatchColour, dispatchLayout, dispatchShapes, dispatchStatus, subagentText, type DispatchInput, type DispatchShape, type LiveLine,
} from "@orchesh/shared";
import { Avatar, avatarSrc, SubagentCircle } from "./Avatar";

/**
 * Dispatch animation (SPEC-2 §3.2, design `docs/avatar-refactor/design-canvas/Dispatch.dc.html`).
 * Plays once in about 1.5 s (CSS in hallmark.css, `.dd`). The final state is drawn by the SVG attributes
 * themselves, so reduced motion (CSS media query, or `reducedMotion`) shows it at once.
 * The shapes come from `dispatchShapes` (@orchesh/shared), which the side panel draws too (loop 7.3).
 * Ids and names only; one role="status" line.
 */
export type DispatchDiagramProps = DispatchInput & {
  /** Skip the animation and draw the final state (the CSS media query does the same). */
  reducedMotion?: boolean;
  className?: string;
};

/** SVG attribute name -> React prop name (only the ones the builder uses). */
const PROP: Record<string, string> = { class: "className", "text-anchor": "textAnchor" };

function draw(s: DispatchShape): ReactNode {
  const props: Record<string, string | number> = { key: s.key };
  for (const [k, v] of Object.entries(s.attrs)) props[PROP[k] ?? k] = v;
  return createElement(s.tag, props, s.text ?? s.children?.map(draw));
}

export function DispatchDiagram(p: DispatchDiagramProps) {
  const l = dispatchLayout(p);
  return (
    <div className={["dd", p.reducedMotion && "dd-still", p.className].filter(Boolean).join(" ")}>
      <svg viewBox={`0 0 ${l.width} ${l.height}`} aria-hidden="true" focusable="false">
        {dispatchShapes(p, (role, palette) => avatarSrc(role, palette)).map(draw)}
      </svg>
      <p className="dd-status" role="status">
        <span className="dd-dot" aria-hidden="true" style={{ background: dispatchColour(l.palette) }} />
        {dispatchStatus(p)}
      </p>
    </div>
  );
}

/** Run statuses whose live line shows the waiting (amber) dot; the words of the line say the rest. */
const WAITING = new Set(["waiting_human", "paused", "ready_to_submit", "queued"]);

/** The pick of THIS order only: the agent, the subagent (null when learning), and whether it is a new subagent. */
export function dispatchPick(p: DispatchInput) {
  const agent = p.agents.find((a) => a.id === p.agentId) ?? null;
  const sub = p.subagentId === "new" ? null : (p.subagents.find((s) => s.id === p.subagentId) ?? null);
  return { agent, sub, isNew: !sub };
}

/**
 * M2 U1/U2: the compact "now" form, drawn in the right panel's slot (or inline above the order box on a narrow
 * screen). One row about 48px tall: the agent (24px) -> a short arrow -> the picked subagent (24px) and its name on
 * one line; a small "new" label when learning starts. Under it ONE live line, the newest. No other subagents, no
 * dashed bubble, no animation. Ids, names and step names only (R2, R3).
 */
export function DispatchNow({ dispatch, line }: { dispatch: DispatchInput | null; line: LiveLine | null }) {
  const pick = dispatch ? dispatchPick(dispatch) : null;
  const palette = pick?.agent?.palette ?? "gst";
  return (
    <div className="dn">
      {dispatch && pick && (
        <p className="dn-pick" title={dispatchStatus(dispatch)}>
          {pick.agent ? <Avatar role="agent" palette={palette} size={24} decorative /> : <Avatar role="orchestrator" size={24} decorative />}
          <svg className="dn-arrow" width="16" height="8" viewBox="0 0 16 8" aria-hidden="true" focusable="false">
            <path d="M1 4h13M11 1l3 3-3 3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <SubagentCircle palette={palette} acronym={pick.sub ? subagentText(pick.sub) : undefined} size={24} decorative />
          <span className="dn-name one-line" aria-hidden="true">{pick.sub?.name ?? pick.agent?.name ?? "Orchesh"}</span>
          {pick.isNew && <span className="dn-new" aria-hidden="true">new</span>}
          {/* The one screen-reader line for the pick, as the full diagram had it. */}
          <span className="sr-only" role="status">{dispatchStatus(dispatch)}</span>
        </p>
      )}
      {line && (
        <p className="dn-line" aria-live="polite">
          <span className={`agent-dot ${WAITING.has(line.status) ? "is-waiting" : "is-working"}`} aria-hidden="true" />
          {/* One line on screen (owner, 2026-12-06): a long step name is cut with "…"; the full text stays in the DOM. */}
          <span className="one-line" title={line.line}>{line.line}</span>
        </p>
      )}
    </div>
  );
}
