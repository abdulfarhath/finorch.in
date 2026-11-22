/**
 * Dev-only login bypass (A-86). `ORCHESH_DEV_AUTH_BYPASS=1` with NODE_ENV not production: every request is
 * the seeded demo user (real row, so foreign keys, RLS and audit rows work). Only user login is skipped:
 * device tokens, run JWTs, skill approval and site legality are untouched. Set in production = refuse to run.
 */
import { CANARY } from "@orchesh/shared";
import { eq, users } from "@orchesh/db";
import type { SessionUser } from "./auth";
import { dbFor } from "./db";

// shortcut: dev-only login bypass as the seeded demo user, owner's request for local testing (2026-11-23) — upgrade: unset ORCHESH_DEV_AUTH_BYPASS and delete this file and its two callers before any deployment
export function devAuthBypass(): boolean {
  if (process.env.ORCHESH_DEV_AUTH_BYPASS !== "1") return false;
  if (process.env.NODE_ENV === "production")
    throw new Error("ORCHESH_DEV_AUTH_BYPASS=1 is set with NODE_ENV=production. Unset it: the login bypass is dev only.");
  return true;
}

/** The seeded demo user, looked up on the jobs pool (users is read before app.user_id is known, like better-auth). */
export async function devBypassUser(): Promise<SessionUser> {
  const [u] = await dbFor("JOBS_DATABASE_URL").select().from(users).where(eq(users.email, CANARY.CANARY_DEMO_USER_EMAIL));
  if (!u) throw new Error(`ORCHESH_DEV_AUTH_BYPASS: demo user ${CANARY.CANARY_DEMO_USER_EMAIL} not found. Run \`pnpm db:seed\`.`);
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    emailVerified: u.emailVerified,
    image: u.image,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
    twoFactorEnabled: u.mfaEnabled,
  };
}
