import type { Metadata } from "next";
import { Placeholder } from "@/components/Placeholder";

export const metadata: Metadata = { title: "Settings" };

export default function Page() {
  return <Placeholder title="Settings" text="API key, limits, rules and extension devices." />;
}
