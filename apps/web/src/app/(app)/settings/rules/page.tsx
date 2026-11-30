import { redirect } from "next/navigation";
import { settingsHref } from "../sections";
import { zCheckSiteForm } from "./schema";

/**
 * loop 9.8: site rules are the "Sites I allow" section of the one Settings page. Old links (the chat's check-site
 * card, the extension) land there; a `?domain=` that is a clean host is kept for the check form, anything else dropped.
 */
export default async function RulesRedirect({ searchParams }: { searchParams: Promise<{ domain?: string | string[] }> }): Promise<never> {
  const domain = zCheckSiteForm.shape.domain.safeParse((await searchParams).domain).data;
  redirect(settingsHref("sites", domain));
}
