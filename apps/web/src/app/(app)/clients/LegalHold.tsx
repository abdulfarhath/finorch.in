"use client";

import { useState, useTransition } from "react";
import { Lock, LockOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Status } from "@/app/(app)/settings/Status";

/** Legal hold state as icon + word + colour (docs/09 U3). Renders nothing when there is no hold. */
export function HoldState({ held }: { held: boolean }) {
  return held ? <Status icon={Lock} word="On legal hold" tone="amber" /> : null;
}

/**
 * Set or lift a legal hold on a client or a run, with a confirm step. `action` is a server action bound to the row.
 * `covers` names what the hold keeps, for example "this client's profile, documents, runs and evidence".
 */
export function LegalHold({
  held, covers, action,
}: { held: boolean; covers: string; action: (hold: boolean) => Promise<{ error?: string }> }) {
  const [pending, start] = useTransition();
  const [message, setMessage] = useState("");

  function onClick() {
    const ask = held
      ? `Lift the legal hold? Records past their delete date can then be deleted by the retention job.`
      : `Put on legal hold? Orchesh will keep ${covers} until you lift the hold.`;
    if (!window.confirm(ask)) return;
    setMessage("");
    start(async () => {
      const r = await action(!held);
      setMessage(r.error ? `Error: ${r.error}` : held ? "Legal hold lifted." : "Legal hold is on.");
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 id="hold-heading" className="font-medium">Legal hold</h2>
        {held ? <HoldState held /> : <Status icon={LockOpen} word="No hold" tone="dim" />}
      </div>
      <p className="text-sm text-text-dim">
        {held
          ? `On hold: ${covers} are kept past their delete dates, and your account cannot be deleted.`
          : `Use a hold when records must be kept for a dispute, notice or audit. It keeps ${covers} past their delete dates.`}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={pending} onClick={onClick}>
          {held ? <LockOpen aria-hidden /> : <Lock aria-hidden />}
          {pending ? "Saving…" : held ? "Lift legal hold" : "Put on legal hold"}
        </Button>
        <p role="status" aria-live="polite" className={`text-sm ${message.startsWith("Error") ? "text-red" : "text-text-dim"}`}>
          {message}
        </p>
      </div>
    </div>
  );
}
