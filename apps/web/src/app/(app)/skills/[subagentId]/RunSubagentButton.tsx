"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { START_CARD_TERMS, SUBAGENT_TERMS as T } from "@orchesh/shared";
import { startInExtension, whyNotStarted } from "@/lib/tell-extension";
import { getWhere, startServerRun } from "@/lib/browser/where";
import { startRun } from "@/lib/browser/start-run";
import { endUnstartedRun, runAction } from "../../chat/actions";

/**
 * "run" (loop 4.1): the same path as the chat's [Run] card. `runAction` start_run = `startSubagentRun` (signed skill,
 * chat session, gov mode, run_progress card), then the extension gets the v3 start. A run the extension did not take
 * ends at once (`endUnstartedRun`); the chat shows the run.
 */
/** The start waits on the chat's "How should I do this?" card (its status line). */
const placeHeld = (r: { status?: string }) => r.status === START_CARD_TERMS.status;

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
      // D-startcard1: the chat asks where the task runs first (the start card); the start waits there.
      if (!r.error && !r.start && placeHeld(r)) {
        router.push(r.chatId ? `/?chat=${r.chatId}` : "/");
        return;
      }
      if (r.error || !r.start) {
        setError(r.error ?? T.runFailed);
        return;
      }
      const s = await startRun({ where: getWhere, server: startServerRun, extension: (id, st) => startInExtension(id, st) }, extensionId, r.start, undefined, "");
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
