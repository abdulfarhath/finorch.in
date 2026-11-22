import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { withUser, type Tx } from "@orchesh/db";
import { getAuth, type SessionUser } from "./auth";
import { appDb } from "./db";
import { devAuthBypass, devBypassUser } from "./dev-auth";

/**
 * The signed-in user of this request, or a redirect to /login.
 * No refresh here: the proxy slides the session expiry and sets the cookie (src/proxy.ts).
 */
export const requireUser = cache(async (): Promise<SessionUser> => {
  const h = await headers(); // first, so pages are dynamic and never prerendered with auth
  if (devAuthBypass()) return devBypassUser(); // dev-only login bypass (src/lib/dev-auth.ts)
  const session = await getAuth().api.getSession({ headers: h, query: { disableRefresh: true } });
  if (!session) redirect("/login");
  return session.user;
});

/** Runs `fn` on the app role pool with app.user_id = the signed-in user, so every query is under RLS. */
export async function withRequestUser<T>(fn: (tx: Tx, user: SessionUser) => Promise<T>): Promise<T> {
  const user = await requireUser();
  return withUser(appDb(), user.id, (tx) => fn(tx, user));
}
