import { redirect } from "next/navigation";

/**
 * loop 9.10 (SPEC-2 §2, brief 2.10): no screen links here any more; the page only redirects to Home.
 * The old page is in git; its files go in stage 3 (brief 3.5).
 */
export default function SaveSubagentRedirect(): never {
  redirect("/");
}
