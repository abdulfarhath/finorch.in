"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ban, Pause, Play, StepForward } from "lucide-react";
import { Button } from "@/components/ui/button";
import { runControl } from "./actions";

type Action = "pause" | "resume" | "stop" | "continue";

const DONE_WORD: Record<Action, string> = {
  pause: "Run paused.", resume: "Run resumed.", stop: "Run stopped.", continue: "Gate closed. The run continues.",
};

/**
 * Continue (open gate) · Pause · Resume · Stop. The server decides which apply (RUN_TRANSITIONS).
 * Rendered only for a live run: the page re-reads the database every 5 s so status, steps and gates stay current (R13).
 */
export function RunControls({
  runId, canPause, canResume, canStop, canContinue,
}: { runId: string; canPause: boolean; canResume: boolean; canStop: boolean; canContinue: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [status, setStatus] = useState("");

  useEffect(() => {
    // shortcut: polls with router.refresh — upgrade: push run status to the page (SSE from runStatusChanged).
    const t = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(t);
  }, [router]);

  function act(action: Action) {
    if (pending) return;
    if (action === "stop" && !window.confirm("Stop this run? You can start the task again from the Queue.")) return;
    setStatus("");
    start(async () => {
      const r = await runControl({ runId, action });
      setStatus(r.error ? `Error: ${r.error}` : DONE_WORD[action]);
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {canContinue && (
        <Button variant="primary" disabled={pending} onClick={() => act("continue")}>
          <StepForward aria-hidden /> Continue
        </Button>
      )}
      {canPause && (
        <Button disabled={pending} onClick={() => act("pause")}>
          <Pause aria-hidden /> Pause
        </Button>
      )}
      {canResume && (
        <Button variant={canContinue ? "secondary" : "primary"} disabled={pending} onClick={() => act("resume")}>
          <Play aria-hidden /> Resume
        </Button>
      )}
      {canStop && (
        <Button disabled={pending} onClick={() => act("stop")}>
          <Ban aria-hidden /> Stop
        </Button>
      )}
      <p role="status" aria-live="polite" className="text-sm text-text-dim">
        {pending ? "Working…" : status}
      </p>
    </div>
  );
}
