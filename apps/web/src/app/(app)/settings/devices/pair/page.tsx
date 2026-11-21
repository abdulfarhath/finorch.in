import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/session";
import { PairCode } from "./PairCode";

export const metadata: Metadata = { title: "Pair a device" };

export default async function PairPage() {
  await requireUser();
  return (
    <div className="flex max-w-xl flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Pair the browser extension</h1>
      <section aria-labelledby="pair-steps" className="flex flex-col gap-3 rounded-xl border bg-surface p-4">
        <h2 id="pair-steps" className="font-medium">
          Steps
        </h2>
        <ol className="list-decimal pl-5 text-sm text-text-dim">
          <li>Open the Orchesh side panel in Chrome or Edge on this computer.</li>
          <li>Get a code here and type it in the side panel.</li>
          <li>The device then shows in Settings → Extension devices.</li>
        </ol>
        <PairCode />
      </section>
      <Link href="/settings" className="text-sm text-purple-light underline underline-offset-2">
        Back to Settings
      </Link>
    </div>
  );
}
