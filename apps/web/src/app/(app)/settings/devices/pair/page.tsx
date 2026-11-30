import { redirect } from "next/navigation";

/** The manual pairing page is gone: the extension connects by itself while the app is open (ExtensionLink). */
export default function PairPage() {
  redirect("/settings/security");
}
