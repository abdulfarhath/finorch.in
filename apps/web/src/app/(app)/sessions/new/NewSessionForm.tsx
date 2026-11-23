"use client";

import { useActionState, useId } from "react";
import { SESSION_TERMS as T } from "@orchesh/shared";
import { createSessionAction, type Result } from "../actions";

export function NewSessionForm({ fallback }: { fallback: string }) {
  const [state, action, pending] = useActionState<Result | null, FormData>(createSessionAction, null);
  const id = useId();
  const error = state && !state.ok ? state.error : null;
  return (
    <form action={action} className="well pad" noValidate>
      <div className="field">
        <label htmlFor={`${id}-title`}>{T.titleOptional}</label>
        <input
          id={`${id}-title`} name="title" className="input" maxLength={200} autoComplete="off" placeholder={fallback}
          aria-describedby={`${id}-hint${error ? ` ${id}-err` : ""}`} aria-invalid={error ? true : undefined}
        />
        <p id={`${id}-hint`} className="note">{T.titleHint(fallback)}</p>
        {error && <p id={`${id}-err`} className="errline" role="alert">{error}</p>}
      </div>
      <div className="btns">
        <button type="submit" className="btn btn--primary" disabled={pending} aria-busy={pending || undefined}>{T.create}</button>
      </div>
    </form>
  );
}
