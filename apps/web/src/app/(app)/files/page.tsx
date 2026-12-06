import { redirect } from "next/navigation";
import { movedHref } from "../settings/sections";

/** D-168 / U10: files is a section of settings. Old links (the chat's file cards) land there; `?kind=`, `?file=` kept. */
export default async function FilesRedirect({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }): Promise<never> {
  redirect(movedHref("files", await searchParams, ["kind", "file"]));
}
