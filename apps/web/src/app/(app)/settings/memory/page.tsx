import type { Metadata } from "next";
import { z } from "zod";
import { SHELL_TERMS } from "@orchesh/shared";
import { MemorySection } from "./MemorySection";

export const metadata: Metadata = { title: SHELL_TERMS.settings.sections.memory };

const zQ = z.string().trim().max(100).catch("");

/** D-168 / U10: Settings › Memory: the rules FINORCH remembers, a search, forget one or all (M5 D6). */
export default async function SettingsMemoryPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const q = zQ.parse((await searchParams).q);
  return <MemorySection q={q} />;
}
