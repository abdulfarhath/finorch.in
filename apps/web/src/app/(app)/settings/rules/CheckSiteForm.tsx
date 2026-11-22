"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FormMessage, fieldErrors } from "@/components/ui/field";
import { checkSiteTerms } from "./actions";
import { RULE_ACTIONS, zCheckSiteForm } from "./schema";

/** Domain + action + terms link → AI proposal → rule_confirm card in chat (B7.7). */
export function CheckSiteForm({ domain }: { domain?: string }) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setDone(false);
    setFormError("");
    const fd = new FormData(e.currentTarget);
    const parsed = zCheckSiteForm.safeParse({ domain: fd.get("domain"), action: fd.get("action"), termsUrl: fd.get("termsUrl") });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues));
    setErrors({});
    setPending(true);
    try {
      const res = await checkSiteTerms(parsed.data);
      setErrors(res.ok ? {} : (res.fields ?? {}));
      if (res.ok) setDone(true);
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
        {done && (
          <>
            Proposal ready. <Link href="/" className="underline underline-offset-2">Open the chat to confirm it</Link>.
          </>
        )}
      </div>
      <Field
        id="domain"
        label="Site"
        defaultValue={domain}
        placeholder="example.com"
        autoComplete="off"
        spellCheck={false}
        hint="The site name only, without https:// or a path."
        required
        error={errors.domain}
        className="font-mono"
      />
      <div className="flex flex-col gap-1.5">
        <label htmlFor="action" className="text-sm font-medium">
          What Orchesh would do there
        </label>
        <select
          id="action"
          name="action"
          defaultValue="*"
          aria-invalid={errors.action ? true : undefined}
          aria-describedby={errors.action ? "action-error" : undefined}
          className="h-9 rounded-lg border border-border-strong bg-bg px-3 text-sm aria-invalid:border-red"
        >
          {Object.entries(RULE_ACTIONS).map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
        {errors.action && (
          <p id="action-error" className="flex items-center gap-1 text-xs text-red">
            <CircleAlert aria-hidden className="size-3.5 shrink-0" />
            {errors.action}
          </p>
        )}
      </div>
      <Field
        id="termsUrl"
        label="Terms page link"
        type="url"
        inputMode="url"
        placeholder="https://example.com/terms"
        autoComplete="off"
        spellCheck={false}
        hint="Must be https:// and on the same site. Orchesh fetches this one page now, and again once a week to spot changes."
        required
        error={errors.termsUrl}
        className="font-mono"
      />
      <Button type="submit" variant="primary" disabled={pending} className="self-start">
        {pending ? "Checking… (up to a minute)" : "Check terms"}
      </Button>
    </form>
  );
}
