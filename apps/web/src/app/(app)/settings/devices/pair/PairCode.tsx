"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/field";
import { createPairCode } from "../../actions";

/** Shows a one-time 8-character pairing code. A new code replaces the old one. */
export function PairCode() {
  const [code, setCode] = useState<{ code: string; until: string } | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function onClick() {
    setPending(true);
    setError("");
    try {
      const res = await createPairCode();
      const until = new Date(res.expiresAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
      setCode({ code: res.code, until });
    } catch {
      setError("Could not make a code. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <FormMessage error={error} />
      <div aria-live="polite" aria-atomic="true">
        {code && (
          <div className="flex flex-col gap-1">
            <p className="text-sm text-text-dim">Your pairing code</p>
            <p className="font-mono text-3xl tracking-[0.3em] select-all">
              <span aria-hidden>{code.code}</span>
              <span className="sr-only">{code.code.split("").join(" ")}</span>
            </p>
            <p className="text-sm text-text-dim">Works once, until {code.until}.</p>
          </div>
        )}
      </div>
      <Button variant="primary" disabled={pending} onClick={onClick} className="self-start">
        {pending ? "Making code…" : code ? "Get a new code" : "Get pairing code"}
      </Button>
    </div>
  );
}
