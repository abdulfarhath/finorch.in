import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/session";
import { CheckSiteForm } from "./CheckSiteForm";
import { zCheckSiteForm } from "./schema";

export const metadata: Metadata = { title: "Check site terms" };

export default async function CheckSitePage({ searchParams }: { searchParams: Promise<{ domain?: string | string[] }> }) {
  await requireUser();
  // ?domain= from the chat's "could not find the terms page" card; anything that is not a clean host is ignored.
  const domain = zCheckSiteForm.shape.domain.safeParse((await searchParams).domain).data;
  return (
    <div className="flex max-w-xl flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Check site terms</h1>
      <section aria-labelledby="check-heading" className="flex flex-col gap-3 rounded-xl border bg-surface p-4">
        <h2 id="check-heading" className="font-medium">
          Propose a site rule
        </h2>
        <p className="text-sm text-text-dim">
          Orchesh reads the site&apos;s terms page once and the AI proposes what Orchesh may do there, quoting the terms.
          You confirm the rule in chat. Government portals are never checked: there you always do it yourself.
        </p>
        <CheckSiteForm domain={domain} />
      </section>
      <Link href="/settings" className="text-sm text-purple-light underline underline-offset-2">
        Back to Settings
      </Link>
    </div>
  );
}
