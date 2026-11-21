"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Field, FormMessage, fieldErrors } from "@/components/ui/field";
import { authClient, authErrorText } from "@/lib/auth-client";

export const MIN_PASSWORD = 12; // same as emailAndPassword.minPasswordLength in src/lib/auth.ts

const signUp = z
  .object({
    name: z.string().trim().min(1, "Enter your name.").max(100, "Use at most 100 characters."),
    email: z.email("Enter a valid email address."),
    password: z.string().min(MIN_PASSWORD, `Use at least ${MIN_PASSWORD} characters.`).max(128, "Use at most 128 characters."),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "The passwords do not match." });

export function SignUpForm() {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const parsed = signUp.safeParse(Object.fromEntries(fd));
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error.issues));
      setFormError("Check the fields marked below.");
      return;
    }
    setErrors({});
    setFormError("");
    setPending(true);
    const { name, email, password } = parsed.data;
    const { error } = await authClient.signUp.email({ name, email, password, callbackURL: "/" });
    setPending(false);
    if (error) return setFormError(authErrorText(error));
    setSentTo(email);
  }

  if (sentTo) {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="text-xl font-semibold">Check your email</h1>
        <p role="status" className="text-sm text-text-dim">
          We sent a link to <span className="text-text">{sentTo}</span>. Open it to verify your address and log in. In
          local development the link is printed in the server log.
        </p>
        <Link href="/login" className="text-sm text-purple-light underline underline-offset-2">
          Back to log in
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">Create your account</h1>
      <FormMessage error={formError} />
      <Field id="name" label="Name" autoComplete="name" autoFocus required error={errors.name} />
      <Field id="email" label="Email" type="email" autoComplete="email" required error={errors.email} />
      <Field
        id="password"
        label="Password"
        type="password"
        autoComplete="new-password"
        required
        hint={`At least ${MIN_PASSWORD} characters.`}
        error={errors.password}
      />
      <Field
        id="confirm"
        label="Confirm password"
        type="password"
        autoComplete="new-password"
        required
        error={errors.confirm}
      />
      <Button type="submit" variant="primary" disabled={pending}>
        {pending ? "Creating account…" : "Create account"}
      </Button>
      <p className="text-sm text-text-dim">
        Have an account?{" "}
        <Link href="/login" className="text-purple-light underline underline-offset-2">
          Log in
        </Link>
      </p>
    </form>
  );
}
