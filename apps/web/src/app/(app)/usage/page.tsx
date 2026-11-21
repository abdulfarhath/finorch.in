import type { Metadata } from "next";
import { Placeholder } from "@/components/Placeholder";

export const metadata: Metadata = { title: "Usage" };

export default function Page() {
  return <Placeholder title="Usage" text="Tokens per run, sub-agent and day." />;
}
