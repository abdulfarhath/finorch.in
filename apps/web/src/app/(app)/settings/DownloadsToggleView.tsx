/** @jsxRuntime automatic */
import { DOWNLOADS_TERMS } from "@orchesh/shared";
import type { DownloadsState } from "@/lib/tell-extension";

const T = DOWNLOADS_TERMS;

/** The toggle's view state: the extension's answer, `checking` before the first answer, `asking` while the browser asks. */
export type ToggleState = DownloadsState["kind"] | "checking" | "asking";
/** Why the last change did not go through (shown once under the toggle). */
export type ToggleSaid = "turnedOn" | "turnedOff" | "refused" | "failed" | null;

/**
 * D-158 (P5b): Settings › this browser: one plain switch "Keep files the site downloads as evidence" with one line of
 * help. Pure (rendered in a test); DownloadsToggle owns the state and talks to the extension.
 */
export function DownloadsToggleView({ state, said, onChange }: { state: ToggleState; said: ToggleSaid; onChange: (on: boolean) => void }) {
  const on = state === "on";
  const usable = state === "on" || state === "off" || state === "failed";
  const line = state === "checking" ? T.checking : state === "asking" ? T.asking : state === "none" ? T.noExtension : said ? T[said] : null;
  return (
    <div className="dl-toggle">
      <label className="tpl-fine">
        <input
          type="checkbox"
          role="switch"
          aria-checked={on}
          aria-describedby="dl-help"
          checked={on}
          disabled={!usable}
          onChange={(e) => onChange(e.target.checked)}
        />{" "}
        {T.toggle}
      </label>
      <p className="note" id="dl-help">{T.help}</p>
      {line && <p className={state === "none" || said === "refused" || said === "failed" ? "errline" : "note"} role="status">{line}</p>}
    </div>
  );
}
