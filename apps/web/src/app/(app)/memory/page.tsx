import { redirect } from "next/navigation";
import { movedHref } from "../settings/sections";

/** D-168 / U10: memory is a section of settings (not a page of its own). Old links land there; `?q=` is kept. */
export default async function MemoryRedirect({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }): Promise<never> {
  redirect(movedHref("memory", await searchParams, ["q"]));
}
