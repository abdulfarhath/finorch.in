"use client";

import { useState, type FormEvent } from "react";
import { RULES_TERMS as T } from "@orchesh/shared";
import { fieldErrors } from "@/components/ui/field";
import { checkSiteTerms } from "./actions";
import { RULE_ACTIONS, zCheckSiteForm } from "./schema";

/** Manual fallback: domain + action + terms link → AI proposal → shows under "new site, confirm once" (and in chat). */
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
    <form onSubmit={onSubmit} noValidate className="well card" aria-labelledby="check-h">
      <p className="note">{T.checkHelp} {T.govNote}</p>
      <div role="status" aria-live="polite" className="note">{done ? T.checkDone : ""}</div>
      <div role="alert" className="errline">{formError}</div>
      <div className="formrow">
        <div className="field">
          <label htmlFor="domain">Site</label>
          <input id="domain" name="domain" className="input" defaultValue={domain} placeholder="example.com" autoComplete="off"
            spellCheck={false} required aria-invalid={errors.domain ? true : undefined} aria-describedby="domain-h" />
          {errors.domain ? <p className="errline">{errors.domain}</p> : <p id="domain-h" className="note">The site name only, without https:// or a path.</p>}
        </div>
        <div className="field">
          <label htmlFor="action">What the AI would do there</label>
          <select id="action" name="action" className="select" defaultValue="*" aria-invalid={errors.action ? true : undefined}>
            {Object.entries(RULE_ACTIONS).map(([v, label]) => (
              <option key={v} value={v}>{label}</option>
            ))}
          </select>
          {errors.action && <p className="errline">{errors.action}</p>}
        </div>
        <div className="field">
          <label htmlFor="termsUrl">Terms page link</label>
          <input id="termsUrl" name="termsUrl" type="url" inputMode="url" className="input" placeholder="https://example.com/terms"
            autoComplete="off" spellCheck={false} required aria-invalid={errors.termsUrl ? true : undefined} aria-describedby="terms-h" />
          {errors.termsUrl ? <p className="errline">{errors.termsUrl}</p> : <p id="terms-h" className="note">Must be https:// and on the same site.</p>}
        </div>
      </div>
      <div className="btns">
        <button type="submit" className="btn btn--primary" disabled={pending}>{pending ? "Checking, up to a minute" : "Check terms"}</button>
      </div>
    </form>
  );
}
