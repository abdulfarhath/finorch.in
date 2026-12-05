import * as React from "react";
import { CircleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

type FieldProps = React.ComponentProps<"input"> & { id: string; label: string; hint?: string; error?: string };

/** Labelled input with hint and error text tied by aria-describedby (docs/09 U3, U8). */
export function Field({ id, label, hint, error, className, ...input }: FieldProps) {
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        name={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={cn("input", className)}
        {...input}
      />
      {hint && <p id={`${id}-hint`} className="note">{hint}</p>}
      {error && (
        <p id={`${id}-error`} className="errline field-error">
          <CircleAlert aria-hidden size={14} />
          {error}
        </p>
      )}
    </div>
  );
}

/** Form-level error. The live region is always in the DOM so screen readers announce each new error. */
export function FormMessage({ error }: { error?: string }) {
  return (
    <div aria-live="assertive" aria-atomic="true">
      {error && (
        <p className="form-error">
          <CircleAlert aria-hidden size={16} />
          <span>Error: {error}</span>
        </p>
      )}
    </div>
  );
}

/** First zod message per field. */
export function fieldErrors(issues: { path: PropertyKey[]; message: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of issues) {
    const key = String(i.path[0] ?? "");
    out[key] ??= i.message;
  }
  return out;
}
