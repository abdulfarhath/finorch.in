/** @jsxRuntime automatic */
import { dispatchStatus, subagentText, type DispatchInput, type LiveLine } from "@orchesh/shared";
import { Avatar, SubagentCircle } from "./Avatar";

/**
 * The router's pick for one order, drawn small in the right panel's "now" slot (DispatchNow). Ids and names only.
 * Review fix 9: the full dispatch diagram (loop 7.1) had no caller left and was removed; the extension side panel
 * still draws it from the shared builder (@orchesh/shared dispatchShapes, apps/extension/src/dispatch-ui.ts).
 */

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
          <span className="dn-name one-line" aria-hidden="true">{pick.sub?.name ?? pick.agent?.name ?? "FINORCH"}</span>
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
