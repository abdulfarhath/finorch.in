import type { Metadata } from "next";
import { getLoginSource } from "@orchesh/db";
import { SHELL_TERMS } from "@orchesh/shared";
import { PM_ADAPTERS, listSources } from "@/lib/pwmgr/source";
import { PM_PROVIDERS } from "@/lib/pwmgr/types";
import { requireUser, withRequestUser } from "@/lib/session";
import { AccountSection } from "./AccountSection";
import { PasswordManagers, type PmRow } from "./PasswordManagers";
import { SavedLogins } from "./SavedLogins";
import { savedLogins } from "@/lib/saved-logins";

export const metadata: Metadata = { title: SHELL_TERMS.settings.sections.security };

/** D-168 / U10: Settings › Security: sign out, two-step login and delete account (D-138), then password managers (#12). */
export default async function SettingsSecurityPage() {
  const user = await requireUser();
  const { list, pref, logins } = await withRequestUser(async (tx, u) => ({ list: await listSources(tx), pref: await getLoginSource(tx, u.id), logins: await savedLogins(tx, u.id) }));
  // Only names, status and the host label go to the browser: never a token or its sealed form.
  const sources: PmRow[] = PM_PROVIDERS.map((provider) => {
    const row = list.find((r) => r.provider === provider);
    const a = PM_ADAPTERS[provider];
    return { provider, name: a.name, status: row ? row.status : "none", label: row?.accountLabel ?? null, fields: a.fields.map((f) => ({ ...f })) };
  });
  return (
    <>
      <AccountSection twoFactorEnabled={!!user.twoFactorEnabled} />
      <PasswordManagers sources={sources} loginSource={pref} />
      <SavedLogins rows={logins} />
    </>
  );
}
