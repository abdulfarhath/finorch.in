import type { Metadata } from "next";
import { Placeholder } from "@/components/Placeholder";

export const metadata: Metadata = { title: "Clients" };

export default function Page() {
  return <Placeholder title="Clients" text="Client profiles, documents and consents." />;
}
