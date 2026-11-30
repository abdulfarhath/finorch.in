"use client";

import { useRouter } from "next/navigation";
import { SHELL_TERMS as T } from "@orchesh/shared";
import { authClient } from "@/lib/auth-client";

/** Sign out, then the login page. Used by the side nav and the Settings page's "Sign out" section. */
export function SignOutButton() {
  const router = useRouter();

  async function signOut() {
    await authClient.signOut();
    router.replace("/login");
    router.refresh();
  }

  return (
    <button type="button" className="btn btn--secondary btn--sm" onClick={signOut}>
      {T.signOut}
    </button>
  );
}
