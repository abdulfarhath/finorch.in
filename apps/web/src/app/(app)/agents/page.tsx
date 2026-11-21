import type { Metadata } from "next";
import { Placeholder } from "@/components/Placeholder";

export const metadata: Metadata = { title: "Agents" };

export default function Page() {
  return <Placeholder title="Agents" text="Your agents, their sub-agents, versions and runs." />;
}
