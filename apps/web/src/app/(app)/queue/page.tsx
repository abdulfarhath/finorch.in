import type { Metadata } from "next";
import { Placeholder } from "@/components/Placeholder";

export const metadata: Metadata = { title: "Queue" };

export default function Page() {
  return <Placeholder title="Queue" text="Your tasks across clients: needs you, running, due, done." />;
}
