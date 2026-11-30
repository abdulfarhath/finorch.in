import { redirect } from "next/navigation";
import { settingsHref } from "../../sections";

/** The manual pairing page is gone: the extension connects by itself (ExtensionLink). Old links land on "This browser". */
export default function PairPage(): never {
  redirect(settingsHref("browser"));
}
