"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { SOLDIER_TERMS as T } from "@orchesh/shared";

/** "run": POST /api/runs (the existing start path: signed skill, session of the current chat, gov mode) then open the run. */
export function RunSoldierButton({ subagentId }: { subagentId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function start() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ subagentId }),
      });
      const body = (await res.json().catch(() => null)) as { run?: { id: string }; error?: string } | null;
      if (!res.ok || !body?.run) {
        setError(body?.error ?? T.runFailed);
        return;
      }
      router.push(`/runs/${body.run.id}`);
    } catch {
      setError(T.runFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className="btn btn--secondary btn--sm" onClick={start} disabled={busy} aria-busy={busy || undefined}>
        {busy ? T.running : T.run}
      </button>
      {error && <p className="errline" role="alert">{error}</p>}
    </>
  );
}
