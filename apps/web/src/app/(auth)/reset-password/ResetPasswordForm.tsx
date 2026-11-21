"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Field, FormMessage, fieldErrors } from "@/components/ui/field";
import { authClient, authErrorText } from "@/lib/auth-client";
import { MIN_PASSWORD } from "../sign-up/SignUpForm";

const reset = z
  .object({
    password: z.string().min(MIN_PASSWORD, `Use at least ${MIN_PASSWORD} characters.`).max(128, "Use at most 128 characters."),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "The passwords do not match." });

const linkClass = "text-sm text-purple-light underline underline-offset-2";

/** Set a new password with the token from the reset link. No token = the link was wrong, used or expired. */
export function ResetPasswordForm({ token }: { token: string }) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [state, setState] = useState<"form" | "done" | "badLink">(token ? "form" : "badLink");
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const parsed = reset.safeParse(Object.fromEntries(new FormData(e.currentTarget)));
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error.issues));
      setFormError("Check the fields marked below.");
      return;
    }
    setErrors({});
    setFormError("");
    setPending(true);
    const { error } = await authClient.resetPassword({ newPassword: parsed.data.password, token });
    setPending(false);
    if (error?.code === "INVALID_TOKEN") return setState("badLink");
    if (error) return setFormError(authErrorText(error));
    setState("done");
  }

  if (state === "badLink") {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="text-xl font-semibold">This link does not work</h1>
        <p role="alert" className="text-sm text-text-dim">
          The reset link is wrong, already used, or older than 1 hour. Ask for a new one.
        </p>
        <Link href="/forgot-password" className={linkClass}>
          Send a new reset link
        </Link>
      </div>
    );
  }

  if (state === "done") {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="text-xl font-semibold">Password changed</h1>
        <p role="status" className="text-sm text-text-dim">
          Your new password is saved and other devices are logged out. Log in with the new password.
        </p>
        <Link href="/login" className={linkClass}>
          Log in
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">Set a new password</h1>
      <FormMessage error={formError} />
      <Field
        id="password"
        label="New password"
        type="password"
        autoComplete="new-password"
        autoFocus
        required
        hint={`At least ${MIN_PASSWORD} characters.`}
        error={errors.password}
      />
      <Field
        id="confirm"
        label="Confirm new password"
        type="password"
        autoComplete="new-password"
        required
        error={errors.confirm}
      />
      <Button type="submit" variant="primary" disabled={pending}>
        {pending ? "Saving…" : "Save new password"}
      </Button>
    </form>
  );
}
