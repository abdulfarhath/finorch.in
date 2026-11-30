import { redirect } from "next/navigation";
import { settingsHref } from "../sections";

/** loop 9.8: two-step login and delete account sit in the "Sign out" section of the one Settings page. */
export default function SecurityRedirect(): never {
  redirect(settingsHref("sign-out"));
}
