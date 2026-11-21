"use client";

import { useActionState } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FormMessage } from "@/components/ui/field";
import { deleteMyAccount, type DeleteResult } from "./actions";
import { DELETE_WORD } from "./delete-word";

/** Delete my account: password re-check and a typed word. The server checks both again. */
export function DeleteAccount() {
  const [state, action, pending] = useActionState<DeleteResult, FormData>(deleteMyAccount, {});
  return (
    <form action={action} noValidate className="flex flex-col gap-3">
      <p className="text-sm text-text-dim">
        This deletes your account and everything in it: clients, documents, skills, runs, evidence, the audit log,
        your API key, paired devices and sessions. It cannot be undone. Download any document or evidence you must
        keep before you delete.
      </p>
      <p className="text-sm text-text-dim">
        Deletion is blocked while a client or run is on legal hold, or a run is still open.
      </p>
      <FormMessage error={state.error} />
      <Field
        id="delete-password"
        name="password"
        label="Password"
        type="password"
        autoComplete="current-password"
        required
        error={state.fieldErrors?.password}
      />
      <Field
        id="delete-confirm"
        name="confirm"
        label={`Type ${DELETE_WORD} to confirm`}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        required
        error={state.fieldErrors?.confirm}
      />
      <Button type="submit" disabled={pending} className="self-start border-red/60 text-red hover:bg-red/10">
        <Trash2 aria-hidden />
        {pending ? "Deleting…" : "Delete my account"}
      </Button>
    </form>
  );
}
