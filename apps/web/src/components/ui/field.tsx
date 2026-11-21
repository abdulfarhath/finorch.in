import * as React from "react";
import { CircleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

type FieldProps = React.ComponentProps<"input"> & { id: string; label: string; hint?: string; error?: string };

/** Labelled input with hint and error text tied by aria-describedby (docs/09 U3, U8). */
export function Field({ id, label, hint, error, className, ...input }: FieldProps) {
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <input
        id={id}
        name={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={cn(
          "h-9 rounded-lg border border-border-strong bg-bg px-3 text-sm aria-invalid:border-red disabled:opacity-50",
          className,
        )}
        {...input}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-text-dim">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="flex items-center gap-1 text-xs text-red">
          <CircleAlert aria-hidden className="size-3.5 shrink-0" />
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
        <p className="flex items-start gap-1.5 rounded-lg border border-red/40 px-3 py-2 text-sm text-red">
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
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
