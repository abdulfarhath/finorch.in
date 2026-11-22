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
        Everything is deleted now: your profile, password and sign-in, two-factor setup, paired devices, API keys,
        sessions with their values and files, chats, runs, evidence, skills, site rules and the audit log. You can no
        longer sign in, and your email address is free again. This cannot be undone. Download any evidence you need first.
      </p>
      <p className="text-sm text-text-dim">Deletion is blocked while a run is still open.</p>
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
