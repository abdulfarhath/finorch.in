"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { z } from "zod";
import { AUTH_TERMS } from "@orchesh/shared";
import { Button, Field, FormMessage, fieldErrors } from "../ui";
import { authClient, authErrorText } from "@/lib/auth-client";

const passwordStep = z.object({
  email: z.email("Enter a valid email address."),
  password: z.string().min(1, "Enter your password."),
});
const totpCode = z.object({ code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code from your app.") });
const backupCode = z.object({ code: z.string().trim().min(1, "Enter one of your backup codes.") });

/** Step 1: email + password. Step 2 (when MFA is on): TOTP code or a backup code. */
export function LoginForm({ next }: { next: string }) {
  const router = useRouter();
  const [step, setStep] = useState<"password" | "code">("password");
  const [useBackup, setUseBackup] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [pending, setPending] = useState(false);

  function done() {
    router.replace(next === "/" ? "/after-login" : next);
    router.refresh();
  }

  async function onPassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const parsed = passwordStep.safeParse({ email: fd.get("email"), password: fd.get("password") });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error.issues));
      setFormError("Check the fields marked below.");
      return;
    }
    setErrors({});
    setFormError("");
    setPending(true);
    const { data, error } = await authClient.signIn.email(parsed.data);
    setPending(false);
    if (error) return setFormError(authErrorText(error));
    if (data && "twoFactorRedirect" in data && data.twoFactorRedirect) return setStep("code");
    done();
  }

  async function onCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const parsed = (useBackup ? backupCode : totpCode).safeParse({ code: new FormData(e.currentTarget).get("code") });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error.issues));
      setFormError("");
      return;
    }
    setErrors({});
    setFormError("");
    setPending(true);
    const { error } = useBackup
      ? await authClient.twoFactor.verifyBackupCode({ code: parsed.data.code })
      : await authClient.twoFactor.verifyTotp({ code: parsed.data.code });
    setPending(false);
    if (error) return setFormError(authErrorText(error));
    done();
  }

  if (step === "code") {
    return (
      <form onSubmit={onCode} noValidate className="flex flex-col gap-4">
        <div>
          <h1>{AUTH_TERMS.twoStep}</h1>
          <p className="small muted auth-sub">
            {useBackup ? "Enter one of your backup codes." : "Enter the 6-digit code from your authenticator app."}
          </p>
        </div>
        <FormMessage error={formError} />
        <Field
          key={useBackup ? "backup" : "totp"}
          id="code"
          label={useBackup ? "Backup code" : "Code"}
          autoComplete="one-time-code"
          inputMode={useBackup ? "text" : "numeric"}
          autoFocus
          required
          error={errors.code}
        />
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Checking…" : "Verify and log in"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            setUseBackup(!useBackup);
            setErrors({});
            setFormError("");
          }}
        >
          {useBackup ? "Use the authenticator app code" : "Use a backup code"}
        </Button>
      </form>
    );
  }

  return (
    <form onSubmit={onPassword} noValidate className="flex flex-col gap-4">
      <h1>{AUTH_TERMS.signIn}</h1>
      <FormMessage error={formError} />
      <Field id="email" label="Email" type="email" autoComplete="email" autoFocus required error={errors.email} />
      <Field
        id="password"
        label="Password"
        type="password"
        autoComplete="current-password"
        required
        error={errors.password}
      />
      <Button type="submit" variant="primary" disabled={pending}>
        {pending ? "Signing in…" : AUTH_TERMS.signIn}
      </Button>
      <Link href="/forgot-password" className="small link">
        Forgot password?
      </Link>
      <p className="small muted">
        No account?{" "}
        <Link href="/sign-up" className="link">
          Sign up
        </Link>
      </p>
    </form>
  );
}
