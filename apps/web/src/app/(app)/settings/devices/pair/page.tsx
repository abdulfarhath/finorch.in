import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/session";
import { PairCode } from "./PairCode";

export const metadata: Metadata = { title: "Pair a device" };

export default async function PairPage() {
  await requireUser();
  return (
    <div className="flex max-w-xl flex-col gap-4 p-6">
      <div className="section-head"><h1>Pair the browser extension</h1></div>
      <section aria-labelledby="pair-steps" className="flex flex-col gap-3 rounded-xl border bg-surface p-4">
        <h2 id="pair-steps" className="font-medium">
          Steps
        </h2>
        <ol className="list-decimal pl-5 text-sm text-text-dim">
          <li>Open the Orchesh side panel in Chrome or Edge on this computer.</li>
          <li>Get a code here and type it in the side panel.</li>
          <li>The side panel then shows you are paired.</li>
        </ol>
        <PairCode />
      </section>
      <Link href="/settings/security" className="link">
        Back to Settings
      </Link>
    </div>
  );
}
