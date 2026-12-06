import { redirect } from "next/navigation";
import { sectionHref } from "../sections";

/** D-168 / U10: the profile section is /settings itself; /settings/profile lands there. */
export default function ProfileRedirect(): never {
  redirect(sectionHref("profile"));
}
