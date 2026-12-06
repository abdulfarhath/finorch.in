"use client";

import { useRouter } from "next/navigation";
import { SHELL_TERMS as T } from "@orchesh/shared";
import { authClient } from "@/lib/auth-client";
import { ICONS } from "./icons";

/**
 * Sign out, then the login page. Used by Settings › Security (a small button with the word) and, with `icon`, by the
 * avatar block at the bottom of the menu (an icon; its name is the tooltip and the aria-label, D-rev18).
 */
export function SignOutButton({ icon = false }: { icon?: boolean }) {
  const router = useRouter();

  async function signOut() {
    await authClient.signOut();
    router.replace("/login");
    router.refresh();
  }

  if (icon) {
    return (
      <button type="button" className="snav-icon" aria-label={T.signOut} title={T.signOut} onClick={signOut}>
        {ICONS.signOut}
      </button>
    );
  }
  return (
    <button type="button" className="btn btn--secondary btn--sm" onClick={signOut}>
      {T.signOut}
    </button>
  );
}
