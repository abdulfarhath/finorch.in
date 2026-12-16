"use client";

import { useState, type FormEvent } from "react";
import { CREDITS_PAGE_TERMS as T } from "@orchesh/shared";
import { fieldErrors } from "@/components/ui/field";
import { zCreditStopForm } from "@/lib/settings";
import { saveCreditStop, type CreditStopResult } from "./actions";

/** "Stop a task above [300] credits": the hold of a task is never above it, and the task asks at 90% of its hold. */
export function CreditStopCard({ value }: { value: number }) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [result, setResult] = useState<CreditStopResult | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setResult(null);
    const parsed = zCreditStopForm.safeParse({ creditStopAbove: new FormData(e.currentTarget).get("creditStopAbove") });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues));
    setErrors({});
    setPending(true);
    try {
      const res = await saveCreditStop(parsed.data);
      setResult(res);
      setErrors(res.fields ?? {});
    } catch {
      setResult({ ok: false, message: T.failed });
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="panel" aria-labelledby="credit-stop-h">
      <div className="section-head"><h2 id="credit-stop-h">{T.stopHeading}</h2></div>
      <form onSubmit={onSubmit} noValidate className="well card">
        <div className="formrow">
          <div className="field">
            <label htmlFor="creditStopAbove">{T.stopLabel}</label>
            <input id="creditStopAbove" name="creditStopAbove" className="input" type="number" inputMode="numeric"
              min={10} max={100000} step={1} defaultValue={value} required
              aria-invalid={errors.creditStopAbove ? true : undefined} aria-describedby="credit-stop-hint" />
            {errors.creditStopAbove && <p className="errline">{errors.creditStopAbove}</p>}
          </div>
        </div>
        <p id="credit-stop-hint" className="note">{T.stopHint}</p>
        <div role="status" aria-live="polite" className={result?.ok ? "note" : "errline"}>{result?.message}</div>
        <div className="btns">
          <button type="submit" className="btn btn--primary" disabled={pending}>{pending ? T.saving : T.save}</button>
        </div>
      </form>
    </section>
  );
}

/** D6: no payments yet. The button only says so. */
export function BuyCredits() {
  const [said, setSaid] = useState(false);
  return (
    <div className="btns">
      <button type="button" className="btn" onClick={() => setSaid(true)} aria-describedby="buy-note">{T.buy}</button>
      <p id="buy-note" role="status" aria-live="polite" className="note">{said ? T.buyNote : ""}</p>
    </div>
  );
}
