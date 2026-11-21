"use client";

import { useState, useTransition } from "react";
import { CircleAlert, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { approveReview } from "./actions";

/** Resumes the run to the SUBMIT gate. The human submits on the portal (R1). */
export function ApproveButton({ runId, disabled }: { runId: string; disabled: boolean }) {
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  return (
    <div className="flex flex-col gap-2">
      <Button
        type="button"
        variant="primary"
        disabled={disabled || pending}
        aria-describedby="approve-note"
        onClick={() => {
          setError("");
          start(async () => {
            const r = await approveReview({ runId });
            if (r.error) setError(r.error);
          });
        }}
      >
        <Send aria-hidden />
        {pending ? "Handing over…" : "Approve and hand over for submit"}
      </Button>
      {error && (
        <p role="alert" className="flex items-center gap-1 text-sm text-red">
          <CircleAlert aria-hidden className="size-4 shrink-0" />
          {error}
        </p>
      )}
    </div>
  );
}
