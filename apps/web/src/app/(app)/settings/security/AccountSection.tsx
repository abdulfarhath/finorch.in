import { ShieldAlert, ShieldCheck } from "lucide-react";
import { SETTINGS_TERMS as T } from "@orchesh/shared";
import { SignOutButton } from "@/components/shell/SignOutButton";
import { DeleteAccount } from "./DeleteAccount";
import { TotpSetup } from "./TotpSetup";

/**
 * Settings › Sign out (loop 9.8, the last section of the one Settings page): sign out, then two-step login and
 * delete account (moved here from the old account tab; logic unchanged, D-138).
 */
export function AccountSection({ twoFactorEnabled }: { twoFactorEnabled: boolean }) {
  return (
    <section className="panel" id="sign-out" aria-labelledby="signout-h">
      <div className="section-head">
        <h2 id="signout-h">{T.sections.signOut}</h2>
        <SignOutButton />
      </div>
      <p className="note">{T.signOutHelp}</p>
      <section aria-labelledby="mfa-heading" className="flex flex-col gap-3 rounded-xl border bg-surface p-4">
        <div className="flex items-center justify-between gap-3">
          <h3 id="mfa-heading" className="font-medium">{T.mfaHeading}</h3>
          {twoFactorEnabled ? (
            <span className="inline-flex items-center gap-1 text-sm text-green">
              <ShieldCheck aria-hidden className="size-4" /> {T.mfaOn}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-sm text-amber">
              <ShieldAlert aria-hidden className="size-4" /> {T.mfaOff}
            </span>
          )}
        </div>
        {twoFactorEnabled ? <p className="text-sm text-text-dim">{T.mfaOnHelp}</p> : <TotpSetup />}
      </section>
      <section aria-labelledby="delete-heading" className="flex flex-col gap-3 rounded-xl border border-red/40 bg-surface p-4">
        <h3 id="delete-heading" className="font-medium">{T.deleteHeading}</h3>
        <DeleteAccount />
      </section>
    </section>
  );
}
