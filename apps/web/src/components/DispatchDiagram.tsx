/** @jsxRuntime automatic */
import { dispatchLayout, dispatchPath, dispatchStatus, type DispatchInput } from "@orchesh/shared";
import { avatarSrc } from "./Avatar";

/**
 * Dispatch animation (SPEC-2 §3.2, design `docs/avatar-refactor/design-canvas/Dispatch.dc.html`).
 * Plays once in about 1.5 s (CSS in hallmark.css, `.dd`). The final state is drawn by the SVG attributes
 * themselves, so reduced motion (CSS media query, or `reducedMotion`) shows it at once.
 * Ids and names only; one role="status" line.
 */
export type DispatchDiagramProps = DispatchInput & {
  /** Skip the animation and draw the final state (the CSS media query does the same). */
  reducedMotion?: boolean;
  className?: string;
};

const AGENT_PX = 52;
const ORCH_PX = 68;
const SUB_R = 20;

export function DispatchDiagram(p: DispatchDiagramProps) {
  const l = dispatchLayout(p);
  const status = dispatchStatus(p);
  const chosen = l.agents.find((a) => a.picked);
  const pick = l.subagents.find((s) => s.picked);
  const colour = `var(--agent-${l.palette})`;
  const orchBottom = l.orchestrator.y + ORCH_PX / 2;
  const agentTop = (y: number) => y - AGENT_PX / 2;
  const agentBottom = (y: number) => y + AGENT_PX / 2 + 18;
  return (
    <div className={["dd", p.reducedMotion && "dd-still", p.className].filter(Boolean).join(" ")}>
      <svg viewBox={`0 0 ${l.width} ${l.height}`} aria-hidden="true" focusable="false">
        {l.agents.map((a) => (
          <path key={`f-${a.id}`} className="dd-faint" d={dispatchPath(l.orchestrator.x, orchBottom, a.x, agentTop(a.y))} />
        ))}
        {chosen && (
          <path
            className="dd-line dd-line1"
            d={dispatchPath(l.orchestrator.x, orchBottom, chosen.x, agentTop(chosen.y))}
            stroke={colour}
            pathLength={1}
          />
        )}
        {chosen &&
          l.subagents.map((s) => (
            <path key={`n-${s.id}`} className="dd-fan" d={dispatchPath(chosen.x, agentBottom(chosen.y), s.x, s.y - SUB_R - 4)} />
          ))}
        {chosen && pick && (
          <path
            className="dd-line dd-line2"
            d={dispatchPath(chosen.x, agentBottom(chosen.y), pick.x, pick.y - SUB_R - 4)}
            stroke={colour}
            pathLength={1}
          />
        )}
        <g className="dd-orch">
          <image
            href={avatarSrc("orchestrator")}
            x={l.orchestrator.x - ORCH_PX / 2}
            y={l.orchestrator.y - ORCH_PX / 2}
            width={ORCH_PX}
            height={ORCH_PX}
          />
        </g>
        {l.agents.map((a) => (
          <g key={`a-${a.id}`} className={a.picked ? "dd-agent dd-chosen" : "dd-agent dd-other"} opacity={a.picked ? 1 : 0.28}>
            <image href={avatarSrc("agent", a.palette)} x={a.x - AGENT_PX / 2} y={agentTop(a.y)} width={AGENT_PX} height={AGENT_PX} />
            <text className="dd-label" x={a.x} y={a.y + AGENT_PX / 2 + 14} textAnchor="middle">
              {a.name}
            </text>
          </g>
        ))}
        {l.subagents.map((s) => (
          <g key={`s-${s.id}`} className={s.picked ? "dd-sub dd-subpick" : "dd-sub"} opacity={s.picked ? 1 : 0.35}>
            {s.isNew ? (
              <circle className="dd-new" cx={s.x} cy={s.y} r={SUB_R} stroke={colour} />
            ) : (
              <circle cx={s.x} cy={s.y} r={SUB_R} fill={colour} />
            )}
            <text className={s.isNew ? "dd-new-text" : "dd-sub-text"} x={s.x} y={s.y + 4} textAnchor="middle">
              {s.text}
            </text>
          </g>
        ))}
        {pick && <circle className="dd-ring" cx={pick.x} cy={pick.y} r={SUB_R + 5} stroke={colour} />}
      </svg>
      <p className="dd-status" role="status">
        <span className="dd-dot" aria-hidden="true" style={{ background: colour }} />
        {status}
      </p>
    </div>
  );
}
