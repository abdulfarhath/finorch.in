"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, FormMessage, fieldErrors } from "@/components/ui/field";
import { type ActionResult, zApiKeyForm } from "@/lib/settings";
import { addApiKey, removeApiKey, testStoredApiKey } from "./actions";
import { KEY_STATUS, Status } from "./Status";

export type StoredKey = { id: string; label: string; last4: string; status: string; lastTested: string | null };

/** BYOK key: add (tested before save), test again, remove. The browser only ever sees label + last 4. */
export function ApiKeySection({ stored }: { stored: StoredKey | null }) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState<"" | "add" | "test" | "remove">("");
  const [confirmRemove, setConfirmRemove] = useState(false);

  async function run(kind: "add" | "test" | "remove", fn: () => Promise<ActionResult>, done: string): Promise<boolean> {
    setFormError("");
    setNotice("");
    setPending(kind);
    try {
      const res = await fn();
      if (res.ok) {
        setErrors({});
        setNotice(done);
      } else {
        setErrors(res.fields ?? {});
        setFormError(res.error);
      }
      return res.ok;
    } catch {
      setFormError("Something went wrong. Try again.");
      return false;
    } finally {
      setPending("");
    }
  }

  async function onAdd(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const parsed = zApiKeyForm.safeParse({ label: fd.get("label"), apiKey: fd.get("apiKey") });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues));
    if (await run("add", () => addApiKey(parsed.data), "Key tested and saved.")) form.reset();
  }

  return (
    <div className="flex flex-col gap-3">
      <FormMessage error={formError} />
      <div role="status" aria-live="polite" className="text-sm text-green empty:hidden">
        {notice}
      </div>
      {stored ? (
        <div className="flex flex-col gap-3">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-text-dim">Label</dt>
            <dd>{stored.label}</dd>
            <dt className="text-text-dim">Key</dt>
            <dd className="font-mono" aria-label={`ending in ${stored.last4.split("").join(" ")}`}>
              sk-ant-…{stored.last4}
            </dd>
            <dt className="text-text-dim">Status</dt>
            <dd>
              <Status {...(KEY_STATUS[stored.status] ?? KEY_STATUS.invalid!)} />
            </dd>
            <dt className="text-text-dim">Last tested</dt>
            <dd className="font-mono">{stored.lastTested ?? "Never"}</dd>
          </dl>
          {confirmRemove ? (
            <div role="group" aria-labelledby="remove-q" className="flex flex-wrap items-center gap-2">
              <p id="remove-q" className="text-sm">
                Remove this key? Runs and chat stop until you add a new one.
              </p>
              <Button
                variant="primary"
                size="sm"
                disabled={!!pending}
                autoFocus
                onClick={() =>
                  run(
                    "remove",
                    () => removeApiKey(stored.id),
                    "Key removed. Also revoke it in the Anthropic console (Settings → API keys) so it cannot be used anywhere.",
                  ).then(() => setConfirmRemove(false))
                }
              >
                {pending === "remove" ? "Removing…" : "Yes, remove key"}
              </Button>
              <Button size="sm" disabled={!!pending} onClick={() => setConfirmRemove(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <div className="flex gap-2">
              <Button
                variant="primary"
                size="sm"
                disabled={!!pending}
                onClick={() => run("test", () => testStoredApiKey(stored.id), "Anthropic accepted the key.")}
              >
                {pending === "test" ? "Testing…" : "Test key"}
              </Button>
              <Button size="sm" disabled={!!pending} onClick={() => setConfirmRemove(true)}>
                Remove key
              </Button>
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={onAdd} noValidate className="flex flex-col gap-3">
          <p className="text-sm text-text-dim">
            Your own Anthropic API key. We test it before saving, store it encrypted and show only the last 4 characters.
          </p>
          <Field id="label" label="Label" placeholder="Office key" maxLength={60} required error={errors.label} />
          <Field
            id="apiKey"
            label="API key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            hint="Starts with sk-ant-. Create one in the Anthropic console."
            required
            error={errors.apiKey}
          />
          <Button type="submit" variant="primary" disabled={!!pending} className="self-start">
            {pending === "add" ? "Testing and saving…" : "Test and save key"}
          </Button>
        </form>
      )}
    </div>
  );
}
