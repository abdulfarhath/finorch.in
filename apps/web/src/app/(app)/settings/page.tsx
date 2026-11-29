import type { Metadata } from "next";
import { SETTINGS_TERMS as T } from "@orchesh/shared";
import { apiKeys, asc, eq, users } from "@orchesh/db";
import { withRequestUser } from "@/lib/session";
import { KeysPanel } from "./KeysPanel";
import { LimitCard } from "./LimitCard";
import { SettingsTabs } from "./SettingsTabs";
import { ThemeChoice } from "./ThemeChoice";

export const metadata: Metadata = { title: T.pageTitle };

/** Settings › API keys (FX8.4, SettingsKeys.html). key_ciphertext is never selected. Rules and account are their own tabs. */
export default async function SettingsPage() {
  const { keys, settings } = await withRequestUser(async (tx, user) => {
    const keys = await tx
      .select({ id: apiKeys.id, label: apiKeys.label, last4: apiKeys.keyLast4, status: apiKeys.status })
      .from(apiKeys)
      .orderBy(asc(apiKeys.createdAt));
    const [u] = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, user.id)).limit(1);
    return { keys, settings: u?.settings };
  });

  return (
    <>
      <SettingsTabs current="keys" />
      <KeysPanel keys={keys} />
      <LimitCard monthlyTokenLimit={settings?.monthlyTokenLimit ?? 2_000_000} alertPct={settings?.alertPct ?? 80} />
      <ThemeChoice />
    </>
  );
}
