"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { CLIENT_KINDS, KIND_LABEL } from "@/lib/clients";
import { createClient, type ActionResult } from "./actions";

export function AddClientForm() {
  const [state, action, pending] = useActionState<ActionResult, FormData>(createClient, {});
  const err = state.fieldErrors ?? {};
  return (
    <form action={action} noValidate className="flex flex-wrap items-start gap-3">
      <div className="min-w-56 flex-1">
        <Field
          id="displayName"
          label="Display name"
          hint="A short label for your list. Profile values go in the client's fields."
          required
          maxLength={120}
          error={err.displayName}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="kind" className="text-sm font-medium">
          Kind
        </label>
        <select
          id="kind"
          name="kind"
          defaultValue="proprietor"
          aria-invalid={err.kind ? true : undefined}
          className="h-9 rounded-lg border border-border-strong bg-bg px-2 text-sm"
        >
          {CLIENT_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit" variant="primary" disabled={pending} className="mt-6.5">
        {pending ? "Adding…" : "Add client"}
      </Button>
    </form>
  );
}
