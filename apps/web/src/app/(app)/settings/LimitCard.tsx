"use client";

import { useState, type FormEvent } from "react";
import { SETTINGS_TERMS as T } from "@orchesh/shared";
import { fieldErrors } from "@/components/ui/field";
import { zLimitsForm } from "@/lib/settings";
import { saveLimit, type KeyResult } from "./keys-actions";

/** The one monthly token limit and the warn percent (users.settings). */
export function LimitCard({ monthlyTokenLimit, alertPct }: { monthlyTokenLimit: number; alertPct: number }) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [result, setResult] = useState<KeyResult | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setResult(null);
    const fd = new FormData(e.currentTarget);
    const parsed = zLimitsForm.safeParse({ monthlyTokenLimit: fd.get("monthlyTokenLimit"), alertPct: fd.get("alertPct") });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues));
    setErrors({});
    setPending(true);
    try {
      const res = await saveLimit(parsed.data);
      setResult(res);
      setErrors(res.fields ?? {});
    } catch {
      setResult({ ok: false, message: "Something went wrong. Try again." });
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="panel" aria-labelledby="limit-h">
      <div className="section-head"><h2 id="limit-h">{T.limitHeading}</h2></div>
      <form onSubmit={onSubmit} noValidate className="well card">
        <div className="formrow">
          <div className="field">
            <label htmlFor="monthlyTokenLimit">{T.monthlyTokens}</label>
            <input id="monthlyTokenLimit" name="monthlyTokenLimit" className="input" type="number" inputMode="numeric"
              min={10000} max={1000000000} step={1} defaultValue={monthlyTokenLimit} required
              aria-invalid={errors.monthlyTokenLimit ? true : undefined} aria-describedby="limit-hint" />
            {errors.monthlyTokenLimit && <p className="errline">{errors.monthlyTokenLimit}</p>}
          </div>
          <div className="field">
            <label htmlFor="alertPct">{T.warnAt}</label>
            <input id="alertPct" name="alertPct" className="input" type="number" inputMode="numeric"
              min={1} max={100} step={1} defaultValue={alertPct} required
              aria-invalid={errors.alertPct ? true : undefined} />
            {errors.alertPct && <p className="errline">{errors.alertPct}</p>}
          </div>
        </div>
        <p id="limit-hint" className="note">{T.limitHint}</p>
        <div role="status" aria-live="polite" className={result?.ok ? "note" : "errline"}>{result?.message}</div>
        <div className="btns">
          <button type="submit" className="btn btn--primary" disabled={pending}>{pending ? T.saving : T.save}</button>
        </div>
      </form>
    </section>
  );
}
