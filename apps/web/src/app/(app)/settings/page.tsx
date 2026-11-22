import type { Metadata } from "next";
import Link from "next/link";
import { apiKeys, eq, rules, users } from "@orchesh/db";
import { withRequestUser } from "@/lib/session";
import { ApiKeySection } from "./ApiKeySection";
import { LimitsForm } from "./LimitsForm";
import { REVIEW_NEEDED, Status, VERDICT } from "./Status";

export const metadata: Metadata = { title: "Settings" };

const fmt = (d: Date | null) =>
  d ? d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : null;

const th = "h-8 px-3 text-left text-xs font-medium text-text-dim";
const td = "h-9 px-3";

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 rounded-xl border bg-surface p-4">
      <h2 id={id} className="font-medium">
        {title}
      </h2>
      {children}
    </section>
  );
}

export default async function SettingsPage() {
  // All reads under RLS as the signed-in user. key_ciphertext is never selected.
  const { key, settings, siteRules } = await withRequestUser(async (tx, user) => {
    const [key] = await tx
      .select({ id: apiKeys.id, label: apiKeys.label, last4: apiKeys.keyLast4, status: apiKeys.status, lastTestedAt: apiKeys.lastTestedAt })
      .from(apiKeys)
      .limit(1);
    const [u] = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, user.id)).limit(1);
    const siteRules = await tx
      .select({
        id: rules.id,
        domain: rules.domain,
        action: rules.action,
        verdict: rules.verdict,
        reviewNeeded: rules.reviewNeeded,
        approvedAt: rules.approvedAt,
      })
      .from(rules)
      .orderBy(rules.domain, rules.action);
    return { key, settings: u?.settings, siteRules };
  });

  return (
    <div className="flex max-w-4xl flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Settings</h1>

      <Section id="key-heading" title="Anthropic API key">
        <ApiKeySection
          stored={key ? { id: key.id, label: key.label, last4: key.last4, status: key.status, lastTested: fmt(key.lastTestedAt) } : null}
        />
      </Section>

      <Section id="limits-heading" title="Monthly token limit">
        <LimitsForm monthlyTokenLimit={settings?.monthlyTokenLimit ?? 2_000_000} alertPct={settings?.alertPct ?? 80} />
      </Section>

      <Section id="devices-heading" title="Extension">
        <p className="text-sm text-text-dim">Pair the Orchesh extension in your browser so the AI can act in your tab.</p>
        <Link
          href="/settings/devices/pair"
          className="self-start text-sm text-purple-light underline underline-offset-2"
        >
          Pair a device
        </Link>
      </Section>

      <Section id="rules-heading" title="Site rules">
        <p className="text-sm text-text-dim">
          What Orchesh may do on each site. You confirm each rule once, in chat, after reading the cited terms.
        </p>
        {siteRules.length === 0 ? (
          <p className="text-sm text-text-dim">No site rules yet. A rule is added when you confirm a site.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b">
                <tr>
                  <th scope="col" className={th}>Site</th>
                  <th scope="col" className={th}>Action</th>
                  <th scope="col" className={th}>Verdict</th>
                  <th scope="col" className={th}>Review</th>
                  <th scope="col" className={th}>Confirmed</th>
                </tr>
              </thead>
              <tbody>
                {siteRules.map((r) => (
                  <tr key={r.id} className="border-b last:border-0">
                    <td className={`${td} font-mono`}>{r.domain}</td>
                    <td className={td}>{r.action}</td>
                    <td className={td}><Status {...VERDICT[r.verdict]} /></td>
                    <td className={td}>{r.reviewNeeded ? <Status {...REVIEW_NEEDED} /> : <span className="text-text-dim">—</span>}</td>
                    <td className={`${td} font-mono`}>{fmt(r.approvedAt) ?? <span className="font-sans text-amber">Not confirmed</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Link href="/settings/rules" className="self-start text-sm text-purple-light underline underline-offset-2">
          Check site terms
        </Link>
      </Section>

      <Section id="security-heading" title="Security">
        <Link href="/settings/security" className="self-start text-sm text-purple-light underline underline-offset-2">
          Two-step login
        </Link>
      </Section>
    </div>
  );
}
