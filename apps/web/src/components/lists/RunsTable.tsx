import Link from "next/link";
import { RUNS_TERMS as T } from "@orchesh/shared";
import { Avatar } from "@/components/Avatar";
import { fmtTok, fmtWhen, iso, runNo } from "@/lib/list-format";
import { avatarStateOfRun, type RunRow } from "@/lib/runs-list";

const TONE = { working: "readout live", waiting: "readout wait", blocked: "readout err", done: "readout live", idle: "readout" } as const;

/** "your turn, otp" · "training, step 7" · "failed, step 4" (plan/UI.md §5: state, comma, reason). */
export function runStateWord(r: RunRow): string {
  const next = r.stepsDone + 1;
  switch (r.status) {
    case "queued":
    case "running":
      return T.stateWith(r.mode === "training" ? T.state.training : T.state.running, r.stepsDone ? T.stepNo(r.stepsDone) : null);
    case "waiting_human":
      return T.stateWith(T.state.waiting_human, r.gate ? r.gate.toLowerCase().replace(/_/g, " ") : null);
    case "failed":
      return T.stateWith(T.state.failed, T.stepNo(next));
    default:
      return T.state[r.status];
  }
}

/** "GST / Registration" · "Order a pant (new)" for a training run with no soldier yet. */
export function subagentTitle(r: RunRow): string {
  if (r.subagent) return r.agent ? `${r.agent} / ${r.subagent}` : r.subagent;
  return T.newSubagent(r.goal?.trim() || T.untitledTraining);
}

/**
 * Runs table (Runs.html): run, soldier, session, state, mode, steps, tokens, when, action. State = avatar (ring + face)
 * + word + colour. Used by the Runs page and the soldier page's "last runs".
 */
export function RunsTable({ rows, caption, hideSubagent = false }: { rows: RunRow[]; caption: string; hideSubagent?: boolean }) {
  return (
    <div className="well tablebox">
      <table>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{T.cols.run}</th>
            {!hideSubagent && <th scope="col">{T.cols.subagent}</th>}
            <th scope="col">{T.cols.session}</th>
            <th scope="col">{T.cols.state}</th>
            <th scope="col">{T.cols.mode}</th>
            <th scope="col" className="num">{T.cols.steps}</th>
            <th scope="col" className="num">{T.cols.tokens}</th>
            <th scope="col" className="num">{T.cols.when}</th>
            <th scope="col"><span className="sr-only">{T.cols.action}</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const n = runNo(r.id);
            const state = avatarStateOfRun(r);
            return (
              <tr key={r.id}>
                <th scope="row">
                  <span className="who-cell">
                    <Avatar role="subagent" palette={r.who} working={state === "working"} size={32} decorative />
                    <Link className="link" href={`/runs/${r.id}`}>{T.runLabel(n)}</Link>
                  </span>
                </th>
                {!hideSubagent && <td className="clip" title={subagentTitle(r)}>{subagentTitle(r)}</td>}
                <td className="readout clip" title={r.sessionTitle}>{r.sessionTitle.toLowerCase()}</td>
                <td className={TONE[state]}>{runStateWord(r)}</td>
                <td className="readout">{T.mode[r.mode]}</td>
                <td className="num readout">{r.stepsDone}</td>
                <td className="num readout">{fmtTok(r.tokens)}</td>
                <td className="num readout"><time dateTime={iso(r.at)}>{fmtWhen(r.at)}</time></td>
                <td className="act">
                  {r.draftSkillId ? (
                    <Link className="btn btn--secondary btn--sm" href={`/skills/save/${r.draftSkillId}`} aria-label={T.saveRun(n)}>
                      {T.save}
                    </Link>
                  ) : (
                    <Link className="btn btn--secondary btn--sm" href={`/runs/${r.id}`} aria-label={T.openRun(n)}>
                      {T.open}
                    </Link>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
