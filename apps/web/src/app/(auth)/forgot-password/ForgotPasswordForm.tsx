"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Field, FormMessage, fieldErrors } from "@/components/ui/field";
import { authClient, authErrorText } from "@/lib/auth-client";

const forgot = z.object({ email: z.email("Enter a valid email address.") });

/** Ask for a reset link. The answer is the same whether or not the account exists. */
export function ForgotPasswordForm() {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const parsed = forgot.safeParse({ email: new FormData(e.currentTarget).get("email") });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues));
    setErrors({});
    setFormError("");
    setPending(true);
    const { error } = await authClient.requestPasswordReset({ email: parsed.data.email, redirectTo: "/reset-password" });
    setPending(false);
    if (error) return setFormError(authErrorText(error));
    setSentTo(parsed.data.email);
  }

  if (sentTo) {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="text-xl font-semibold">Check your email</h1>
        <p role="status" className="text-sm text-text-dim">
          If an account exists for <span className="text-text">{sentTo}</span>, we sent a link to set a new password.
          The link works for 1 hour. In local development the link is printed in the server log.
        </p>
        <Link href="/login" className="text-sm text-purple-light underline underline-offset-2">
          Back to log in
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold">Forgot your password?</h1>
        <p className="mt-1 text-sm text-text-dim">Enter your email. We send a link to set a new password.</p>
      </div>
      <FormMessage error={formError} />
      <Field id="email" label="Email" type="email" autoComplete="email" autoFocus required error={errors.email} />
      <Button type="submit" variant="primary" disabled={pending}>
        {pending ? "Sending…" : "Send reset link"}
      </Button>
      <Link href="/login" className="text-sm text-purple-light underline underline-offset-2">
        Back to log in
      </Link>
    </form>
  );
}
