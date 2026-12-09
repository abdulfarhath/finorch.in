import type { Metadata } from "next";
import { SHELL_TERMS } from "@orchesh/shared";
import { HttpAllowlistSection } from "../rules/HttpAllowlistSection";
import { SitesSection } from "../rules/SitesSection";
import { zCheckSiteForm } from "../rules/schema";

export const metadata: Metadata = { title: SHELL_TERMS.settings.sections.sites };

/**
 * D-168 / U10: Settings › Sites: the allowed sites and their rules (R5). `?domain=` from the chat's check-site card
 * pre-fills the check form; anything that is not a clean host is ignored.
 */
export default async function SettingsSitesPage({ searchParams }: { searchParams: Promise<{ domain?: string | string[] }> }) {
  const domain = zCheckSiteForm.shape.domain.safeParse((await searchParams).domain).data;
  return (
    <>
      <SitesSection domain={domain} />
      <HttpAllowlistSection />
    </>
  );
}
