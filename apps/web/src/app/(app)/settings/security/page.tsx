import type { Metadata } from "next";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { requireUser } from "@/lib/session";
import { DeleteAccount } from "./DeleteAccount";
import { TotpSetup } from "./TotpSetup";

export const metadata: Metadata = { title: "Security" };

// Minimal MFA page for B3.2; B3.3 builds Settings proper.
export default async function SecurityPage() {
  const user = await requireUser();
  return (
    <div className="flex max-w-xl flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Security</h1>
      <section aria-labelledby="mfa-heading" className="flex flex-col gap-3 rounded-xl border bg-surface p-4">
        <div className="flex items-center justify-between gap-3">
          <h2 id="mfa-heading" className="font-medium">
            Two-step login (authenticator app)
          </h2>
          {user.twoFactorEnabled ? (
            <span className="inline-flex items-center gap-1 text-sm text-green">
              <ShieldCheck aria-hidden className="size-4" /> On
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-sm text-amber">
              <ShieldAlert aria-hidden className="size-4" /> Off
            </span>
          )}
        </div>
        {user.twoFactorEnabled ? (
          <p className="text-sm text-text-dim">Each login asks for a code from your authenticator app.</p>
        ) : (
          <TotpSetup />
        )}
      </section>
      <section aria-labelledby="delete-heading" className="flex flex-col gap-3 rounded-xl border border-red/40 bg-surface p-4">
        <h2 id="delete-heading" className="font-medium">Delete my account</h2>
        <DeleteAccount />
      </section>
    </div>
  );
}
