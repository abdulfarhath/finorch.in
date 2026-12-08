"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { SUBAGENT_TERMS as T } from "@orchesh/shared";
import { startInExtension, whyNotStarted } from "@/lib/tell-extension";
import { getWhere, startServerRun } from "@/lib/browser/where";
import { endUnstartedRun, runAction } from "../../chat/actions";

/**
 * "run" (loop 4.1): the same path as the chat's [Run] card. `runAction` start_run = `startSubagentRun` (signed skill,
 * chat session, gov mode, run_progress card), then the extension gets the v3 start. A run the extension did not take
 * ends at once (`endUnstartedRun`); the chat shows the run.
 */
export function RunSubagentButton({ subagentId, extensionId, label, onStarted }: {
  subagentId: string;
  extensionId: string | null;
  /** Accessible name when the button sits in a list (loop 9.2: "Run <name>"). */
  label?: string;
  /** Called once the extension took the run; default = go to Home. */
  onStarted?: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function start() {
    setBusy(true);
    setError("");
    try {
      const r = await runAction({ type: "start_run", subagentId });
      if (r.error || !r.start) {
        setError(r.error ?? T.runFailed);
        return;
      }
      const s = getWhere() === "server"
        ? await startServerRun({ run_id: r.start.run_id, mode: r.start.mode, ...(r.start.start_url ? { start_url: r.start.start_url } : {}), ...(r.start.title ? { title: r.start.title } : {}), ...(r.start.who ? { who: r.start.who } : {}) })
            .then((x) => ({ ok: x.ok, said: x.ok ? "" : (x.error ?? "") }))
        : await startInExtension(extensionId, r.start);
      if (!s.ok) {
        await endUnstartedRun({ runId: r.start.run_id, why: whyNotStarted(s.said) });
        setError(s.said);
        return;
      }
      if (onStarted) onStarted();
      else router.push("/");
    } catch {
      setError(T.runFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className="btn btn--secondary btn--sm" onClick={start} disabled={busy} aria-busy={busy || undefined} aria-label={label}>
        {busy ? T.running : T.run}
      </button>
      {error && <p className="errline" role="alert">{error}</p>}
    </>
  );
}
