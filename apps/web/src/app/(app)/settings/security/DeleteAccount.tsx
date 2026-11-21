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
        Deleted now: your profile, password and sign-in, sessions, two-factor setup, paired devices, API key, clients
        with their PII vault, fields, documents and consents, chats, reminders, skills, rules and Teach recordings. You
        can no longer sign in, and your email address is free again. This cannot be undone.
      </p>
      <p className="text-sm text-text-dim">
        Kept because the law asks for it, then deleted on its own: tax evidence (masked screenshots, receipts, field
        sheets) and the audit log for 8 years from the day each item was recorded; run records (steps and checks, no
        values) and AI token counts for 2 years, or as long as evidence of that run is kept. Nobody can open them
        from the app. They keep no name, email or client detail; a client they belong to stays only as
        &ldquo;Deleted client&rdquo;. Download any document or evidence you need before you delete.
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
