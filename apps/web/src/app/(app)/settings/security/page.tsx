import type { Metadata } from "next";
import Link from "next/link";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { SETTINGS_TERMS as T } from "@orchesh/shared";
import { requireUser } from "@/lib/session";
import { SettingsTabs } from "../SettingsTabs";
import { DeleteAccount } from "./DeleteAccount";
import { TotpSetup } from "./TotpSetup";

export const metadata: Metadata = { title: "Security" };

// Settings › account tab: extension pairing link, MFA and delete account. Logic is unchanged; only the frame is Hallmark.
export default async function SecurityPage() {
  const user = await requireUser();
  return (
    <>
      <SettingsTabs current="account" />
      <section className="panel" aria-labelledby="ext-heading">
        <div className="section-head"><h2 id="ext-heading">{T.extensionHeading}</h2></div>
        <div className="well card">
          <p className="note">{T.extensionHelp}</p>
          <div className="btns">
            <Link className="btn btn--secondary btn--sm" href="/settings/devices/pair">{T.pairLink}</Link>
          </div>
        </div>
      </section>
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
    </>
  );
}
