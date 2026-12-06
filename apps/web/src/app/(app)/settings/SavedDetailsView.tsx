/** @jsxRuntime automatic */
import type { ReactNode } from "react";
import { SHELL_TERMS, isSecretName } from "@orchesh/shared";

const T = SHELL_TERMS.settings.saved;

/** One profile value as settings shows it: name, label, where it came from, its check. Never the value (R2). */
export interface SavedDetailRow {
  /** `profile.pan` */
  name: string;
  label: string;
  source: keyof typeof T.sources;
  valid: boolean;
}

/** The plain name: a value read from a file carries "(from file.x)" in its label; the source column says "a file". */
export const plainLabel = (label: string) => label.replace(/ \(from file\.[a-z0-9_]+\)$/, "");

/** A detail the user may type a new value for here (a password is kept only by the login card, J4). */
export const canChange = (name: string) => !isSecretName(name.replace(/^profile\./, "session."));

/**
 * CORE2-1b (D-core2-1b4): Settings › Profile › saved details. The user's profile values by plain name (the label, never
 * the code name) and where each came from; the value is always hidden. `controls` renders the change / forget buttons
 * (a client component on the page). Hook-free, so it renders in a unit test.
 */
export function SavedDetailsView({ rows, controls }: { rows: SavedDetailRow[]; controls?: (r: SavedDetailRow) => ReactNode }) {
  return (
    <section className="panel" id="saved" aria-labelledby="saved-h">
      <div className="section-head"><h2 id="saved-h">{T.title}</h2></div>
      <p className="note">{T.note}</p>
      {rows.length === 0 ? (
        <p className="note">{T.empty}</p>
      ) : (
        <div className="well tablebox">
          <table>
            <thead>
              <tr>
                <th scope="col">{T.detail}</th>
                <th scope="col">{T.from}</th>
                <th scope="col">{T.value}</th>
                <th scope="col"><span className="sr-only">{T.change}</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.name}>
                  <th scope="row">{plainLabel(r.label)}</th>
                  <td className="readout">{T.sources[r.source]}</td>
                  <td className={r.valid ? "readout" : "readout wait"}>
                    <span aria-label={T.hidden}>••••••</span>{r.valid ? "" : ` · ${T.check}`}
                  </td>
                  <td className="act">{controls?.(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
