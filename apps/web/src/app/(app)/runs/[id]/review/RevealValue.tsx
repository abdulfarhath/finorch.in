"use client";

import { useEffect, useState, useTransition, type FocusEvent } from "react";
import { CircleAlert, Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { revealReviewField } from "./actions";

/** A revealed value is hidden again after this long (docs/11 T5; same as the client profile FieldRow). */
const REVEAL_MS = 30_000;

/** Masked value with Show / Hide for one field (audited per reveal). Hides after 30 s or when focus leaves the cell. */
export function RevealValue({ runId, bind, label, masked }: { runId: string; bind: string; label: string; masked: string }) {
  const [revealed, setRevealed] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  useEffect(() => {
    if (revealed === null) return;
    const t = setTimeout(() => setRevealed(null), REVEAL_MS);
    return () => clearTimeout(t);
  }, [revealed]);

  function show() {
    setError("");
    start(async () => {
      const r = await revealReviewField({ runId, bind });
      if (r.error) setError(r.error);
      else setRevealed(r.value ?? null);
    });
  }

  function onBlur(e: FocusEvent<HTMLDivElement>) {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setRevealed(null);
  }

  return (
    <div onBlur={onBlur} className="flex flex-col">
      <div className="flex items-center gap-2">
        <span className="font-mono" aria-live="polite" tabIndex={revealed !== null ? 0 : undefined}>
          {revealed ?? masked}
        </span>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={pending}
          onClick={() => (revealed !== null ? setRevealed(null) : show())}
        >
          {revealed !== null ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
          {revealed !== null ? "Hide" : "Show"}
          <span className="sr-only">{label}</span>
        </Button>
      </div>
      {error && (
        <p role="alert" className="flex items-center gap-1 py-1 text-xs text-red">
          <CircleAlert aria-hidden className="size-3.5 shrink-0" />
          {error}
        </p>
      )}
    </div>
  );
}
