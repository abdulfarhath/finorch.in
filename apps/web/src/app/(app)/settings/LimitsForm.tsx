"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, FormMessage, fieldErrors } from "@/components/ui/field";
import { zLimitsForm } from "@/lib/settings";
import { saveLimits } from "./actions";

/** Monthly token limit + alert % (users.settings). The per-run cap is fixed in ai-proxy. */
export function LimitsForm({ monthlyTokenLimit, alertPct }: { monthlyTokenLimit: number; alertPct: number }) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setNotice("");
    setFormError("");
    const fd = new FormData(e.currentTarget);
    const parsed = zLimitsForm.safeParse({ monthlyTokenLimit: fd.get("monthlyTokenLimit"), alertPct: fd.get("alertPct") });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues));
    setPending(true);
    try {
      const res = await saveLimits(parsed.data);
      setErrors(res.ok ? {} : (res.fields ?? {}));
      if (res.ok) setNotice("Limits saved.");
      else setFormError(res.error);
    } catch {
      setFormError("Something went wrong. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <FormMessage error={formError} />
      <div role="status" aria-live="polite" className="text-sm text-green empty:hidden">
        {notice}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          id="monthlyTokenLimit"
          label="Monthly token limit"
          type="number"
          inputMode="numeric"
          min={10_000}
          max={1_000_000_000}
          step={1}
          defaultValue={monthlyTokenLimit}
          hint="AI calls stop for the month when this many tokens are used."
          required
          error={errors.monthlyTokenLimit}
          className="font-mono"
        />
        <Field
          id="alertPct"
          label="Alert at (%)"
          type="number"
          inputMode="numeric"
          min={1}
          max={100}
          step={1}
          defaultValue={alertPct}
          hint="Warn when this share of the limit is used."
          required
          error={errors.alertPct}
          className="font-mono"
        />
      </div>
      <Button type="submit" variant="primary" disabled={pending} className="self-start">
        {pending ? "Saving…" : "Save limits"}
      </Button>
    </form>
  );
}
