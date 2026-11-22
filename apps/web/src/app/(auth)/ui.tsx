/**
 * Hallmark form parts for the signed-out pages (FX8.6, SignIn.html). Same props as components/ui/{button,field},
 * so the auth forms keep their logic and only change the import.
 */
import * as React from "react";
import { cn } from "@/lib/utils";

export { FormMessage, fieldErrors } from "@/components/ui/field";

type ButtonProps = React.ComponentProps<"button"> & { variant?: "primary" | "secondary" | "ghost"; size?: "sm" | "md" };

export function Button({ variant = "secondary", size = "md", className, ...props }: ButtonProps) {
  return (
    <button
      className={cn("btn", variant === "primary" ? "btn--primary" : "btn--secondary", size === "sm" && "btn--sm", className)}
      {...props}
    />
  );
}

type FieldProps = React.ComponentProps<"input"> & { id: string; label: string; hint?: string; error?: string };

/** Labelled input; hint and error tied by aria-describedby. */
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
        className={cn("input auth-input", className)}
        {...input}
      />
      {hint && <p id={`${id}-hint`} className="note">{hint}</p>}
      {error && <p id={`${id}-error`} className="errline">{error}</p>}
    </div>
  );
}
