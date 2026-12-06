import { redirect } from "next/navigation";
import { movedHref } from "../settings/sections";

/** D-168 / U10: usage is a section of settings. Old links land there; `?by=` is kept. */
export default async function UsageRedirect({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }): Promise<never> {
  redirect(movedHref("usage", await searchParams, ["by"]));
}
