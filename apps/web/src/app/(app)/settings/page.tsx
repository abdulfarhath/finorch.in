import type { Metadata } from "next";
import Link from "next/link";
import { Placeholder } from "@/components/Placeholder";

export const metadata: Metadata = { title: "Settings" };

export default function Page() {
  return (
    <>
      <Placeholder title="Settings" text="API key, limits, rules and extension devices." />
      <Link href="/settings/security" className="mx-6 text-sm text-purple-light underline underline-offset-2">
        Security: two-step login
      </Link>
    </>
  );
}
