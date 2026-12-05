"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { encode } from "uqr";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Field, FormMessage, fieldErrors } from "@/components/ui/field";
import { authClient, authErrorText } from "@/lib/auth-client";

const passwordForm = z.object({ password: z.string().min(1, "Enter your password.") });
const codeForm = z.object({ code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code from your app.") });

/** QR code as inline SVG. Always dark on white with a 4-module quiet zone, so phone cameras read it in any theme. */
function QrCode({ value, label }: { value: string; label: string }) {
  const { data, size } = encode(value, { ecc: "M", border: 4 });
  const d = data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : []))).join("");
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" className="qr">
      <rect width={size} height={size} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

type Setup = { secret: string; uri: string; backupCodes: string[] };

/** Enable TOTP: confirm password, add the key to an authenticator app, then prove it with one code. */
export function TotpSetup() {
  const router = useRouter();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [pending, setPending] = useState(false);

  async function onPassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const parsed = passwordForm.safeParse({ password: new FormData(e.currentTarget).get("password") });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues));
    setErrors({});
    setFormError("");
    setPending(true);
    const { data, error } = await authClient.twoFactor.enable({ password: parsed.data.password });
    setPending(false);
    if (error) return setFormError(authErrorText(error));
    if (!data || !("totpURI" in data) || !data.totpURI) return setFormError("Setup did not return a key. Try again.");
    const secret = new URL(data.totpURI).searchParams.get("secret") ?? "";
    setSetup({ secret, uri: data.totpURI, backupCodes: data.backupCodes ?? [] });
  }

  async function onCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const parsed = codeForm.safeParse({ code: new FormData(e.currentTarget).get("code") });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues));
    setErrors({});
    setFormError("");
    setPending(true);
    const { error } = await authClient.twoFactor.verifyTotp({ code: parsed.data.code });
    setPending(false);
    if (error) return setFormError(authErrorText(error));
    router.refresh();
  }

  if (!setup) {
    return (
      <form onSubmit={onPassword} noValidate className="form-col form-col--tight">
        <p className="note">Turn on a second step at login. Confirm your password to start.</p>
        <FormMessage error={formError} />
        <Field
          id="password"
          label="Password"
          type="password"
          autoComplete="current-password"
          required
          error={errors.password}
        />
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Starting…" : "Set up authenticator app"}
        </Button>
      </form>
    );
  }

  return (
    <form onSubmit={onCode} noValidate className="form-col">
      <div className="form-col form-col--tight">
        <h3 className="row-title">1. Scan this QR code with your authenticator app</h3>
        <QrCode value={setup.uri} label="QR code to add Orchesh to your authenticator app" />
        <p className="note">
          Cannot scan? Choose “enter a setup key” in the app (time based, 6 digits) and type this key:
        </p>
        <code className="codebox">{setup.secret}</code>
        <a href={setup.uri} className="small link">
          Open in authenticator app (on this device)
        </a>
      </div>
      <div className="form-col form-col--tight">
        <h3 className="row-title">2. Save your backup codes</h3>
        <p className="note">Each code works once if you lose your phone. They are shown only now.</p>
        <ul aria-label="Backup codes" className="codegrid">
          {setup.backupCodes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      </div>
      <FormMessage error={formError} />
      <Field
        id="code"
        label="3. Enter the 6-digit code from the app"
        autoComplete="one-time-code"
        inputMode="numeric"
        required
        error={errors.code}
      />
      <Button type="submit" variant="primary" disabled={pending}>
        {pending ? "Checking…" : "Turn on two-step login"}
      </Button>
    </form>
  );
}
