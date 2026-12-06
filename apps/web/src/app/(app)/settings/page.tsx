import type { Metadata } from "next";
import { SETTINGS_TERMS as T } from "@orchesh/shared";
import { apiKeys, asc, eq, users } from "@orchesh/db";
import { requireUser, withRequestUser } from "@/lib/session";
import { loadTokensThisMonth } from "@/lib/shell-data";
import { KeysPanel } from "./KeysPanel";
import { MemorySection } from "./memory/MemorySection";
import { LimitCard } from "./LimitCard";
import { SitesSection } from "./rules/SitesSection";
import { zCheckSiteForm } from "./rules/schema";
import { AccountSection } from "./security/AccountSection";
import { ThemeChoice } from "./ThemeChoice";
import { DownloadsToggle } from "./DownloadsToggle";
import { extensionId } from "@/lib/extension-id";

export const metadata: Metadata = { title: T.pageTitle };

/**
 * Settings, one page (loop 9.8, brief 2.7): API key (+ limit), Sites I allow, This browser, Theme, Sign out.
 * The old sub-routes redirect to the section anchors (`sections.ts`). key_ciphertext is never selected.
 */
export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ domain?: string | string[] }> }) {
  // ?domain= from the chat's check-site card; anything that is not a clean host is ignored.
  const domain = zCheckSiteForm.shape.domain.safeParse((await searchParams).domain).data;
  const user = await requireUser();
  const { keys, settings, used } = await withRequestUser(async (tx, u) => {
    const keys = await tx
      .select({ id: apiKeys.id, label: apiKeys.label, last4: apiKeys.keyLast4, status: apiKeys.status })
      .from(apiKeys)
      .orderBy(asc(apiKeys.createdAt));
    const [row] = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, u.id)).limit(1);
    // M4 W4: "tokens this month" moved here from the right panel; same count as the shell (ai_usage, this month).
    return { keys, settings: row?.settings, used: await loadTokensThisMonth(tx) };
  });

  return (
    <>
      <div className="section-head"><h1>{T.pageTitle}</h1></div>
      <KeysPanel keys={keys} />
      <LimitCard monthlyTokenLimit={settings?.monthlyTokenLimit ?? 2_000_000} alertPct={settings?.alertPct ?? 80} used={used} />
      <SitesSection domain={domain} />
      <MemorySection />
      <section className="panel" id="browser" aria-labelledby="browser-h">
        <div className="section-head"><h2 id="browser-h">{T.sections.browser}</h2></div>
        <div className="well card">
          <p className="note">{T.extensionHelp}</p>
          <DownloadsToggle extensionId={extensionId()} />
        </div>
      </section>
      <ThemeChoice />
      <AccountSection twoFactorEnabled={!!user.twoFactorEnabled} />
    </>
  );
}
