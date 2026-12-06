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
  const user = await sessionUser();
  if (!user) redirect("/login");
  return user;
});

/**
 * S2 (SPEC-5 §7, CORE2-0 bench): the scenario bench runs server actions outside a Next request. It puts an
 * AsyncLocalStorage-like store on globalThis and runs each action inside it; `sessionUser` reads it first. Unset in
 * the app (no store, or no user in it), so the request path below is unchanged.
 */
const benchUser = () =>
  (globalThis as { orcheshBenchUser?: { getStore(): SessionUser | undefined } }).orcheshBenchUser?.getStore() ?? null;

/** The signed-in user of this request, or null (for routes that answer 401 instead of redirecting). */
export const sessionUser = cache(async (): Promise<SessionUser | null> => {
  const bench = benchUser();
  if (bench) return bench;
  const h = await headers(); // first, so pages are dynamic and never prerendered with auth
  if (devAuthBypass()) return devBypassUser(); // dev-only login bypass (src/lib/dev-auth.ts)
  const session = await getAuth().api.getSession({ headers: h, query: { disableRefresh: true } });
  return session?.user ?? null;
});

/** Runs `fn` on the app role pool with app.user_id = the signed-in user, so every query is under RLS. */
export async function withRequestUser<T>(fn: (tx: Tx, user: SessionUser) => Promise<T>): Promise<T> {
  const user = await requireUser();
  return withUser(appDb(), user.id, (tx) => fn(tx, user));
}
