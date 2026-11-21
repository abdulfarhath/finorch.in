"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, FormMessage } from "@/components/ui/field";
import { FILE_ACCEPT, checkFile, postForm } from "./Documents";

/** Record consent: signed date + optional signed copy. Each record is kept; the latest one counts. */
export function ConsentForm({ clientId, version, hasConsent }: { clientId: string; version: string; hasConsent: boolean }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [pending, setPending] = useState(false);
  const today = new Date().toLocaleDateString("en-CA"); // yyyy-mm-dd in the user's time zone

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    setDone("");
    if (!fd.get("signedAt")) return setError("Enter the date the client signed.");
    const bad = checkFile(fd.get("file") as File | null, false);
    if (bad) return setError(bad);
    setError("");
    setPending(true);
    const msg = await postForm(`/api/clients/${clientId}/consent`, fd);
    setPending(false);
    if (msg) return setError(msg);
    form.reset();
    setDone("Consent recorded.");
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3 border-t pt-3">
      <h3 className="text-sm font-medium">
        {hasConsent ? "Record a new consent" : "Record consent"} (notice version <span className="font-mono">{version}</span>)
      </h3>
      <FormMessage error={error} />
      <div className="flex flex-wrap items-end gap-3">
        <Field id="signedAt" label="Signed on" type="date" max={today} defaultValue={today} required />
        <div className="flex flex-col gap-1.5">
          <label htmlFor="consent-file" className="text-sm font-medium">Signed copy (optional)</label>
          <input
            id="consent-file"
            name="file"
            type="file"
            accept={FILE_ACCEPT}
            aria-describedby="consent-file-hint"
            className="text-sm file:mr-3 file:h-9 file:rounded-lg file:border file:border-border-strong file:bg-surface file:px-3 file:text-text"
          />
        </div>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Saving…" : "Record consent"}
        </Button>
      </div>
      <p id="consent-file-hint" className="text-xs text-text-dim">PDF, JPEG or PNG, up to 10 MB. Stored encrypted.</p>
      <p aria-live="polite" className="text-sm text-green">{done}</p>
    </form>
  );
}
