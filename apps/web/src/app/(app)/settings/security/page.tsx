import type { Metadata } from "next";
import { SHELL_TERMS } from "@orchesh/shared";
import { requireUser } from "@/lib/session";
import { AccountSection } from "./AccountSection";

export const metadata: Metadata = { title: SHELL_TERMS.settings.sections.security };

/** D-168 / U10: Settings › Security: sign out, two-step login and delete account (D-138; logic unchanged). */
export default async function SettingsSecurityPage() {
  const user = await requireUser();
  return <AccountSection twoFactorEnabled={!!user.twoFactorEnabled} />;
}
