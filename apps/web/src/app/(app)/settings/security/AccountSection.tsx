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
      <section aria-labelledby="mfa-heading" className="well pad">
        <div className="section-head">
          <h3 id="mfa-heading" className="row-title">{T.mfaHeading}</h3>
          {twoFactorEnabled ? (
            <span className="tpl-state readout live">
              <ShieldCheck aria-hidden size={16} /> {T.mfaOn}
            </span>
          ) : (
            <span className="tpl-state readout wait">
              <ShieldAlert aria-hidden size={16} /> {T.mfaOff}
            </span>
          )}
        </div>
        {twoFactorEnabled ? <p className="note">{T.mfaOnHelp}</p> : <TotpSetup />}
      </section>
      <section aria-labelledby="delete-heading" className="well well--danger pad">
        <h3 id="delete-heading" className="row-title">{T.deleteHeading}</h3>
        <DeleteAccount />
      </section>
    </section>
  );
}
