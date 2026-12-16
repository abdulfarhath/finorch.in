import { createDb, type Db } from "@orchesh/db";
import "./credits/register"; // credits plan: the run meter + credit check (no-ops while FINORCH_CREDITS is off)

type DbEnv = "APP_DATABASE_URL" | "JOBS_DATABASE_URL";

// One pool per role, kept on globalThis so dev reloads do not open new pools.
const pools = globalThis as unknown as { orcheshPools?: Partial<Record<DbEnv, Db>> };

/** Lazy, so `next build` does not need the env. */
export function dbFor(env: DbEnv): Db {
  const url = process.env[env];
  if (!url) throw new Error(`${env} is not set (see .env.example)`);
  return ((pools.orcheshPools ??= {})[env] ??= createDb(url));
}

/** App role: RLS applies. Use only through withRequestUser (src/lib/session.ts). */
export const appDb = () => dbFor("APP_DATABASE_URL");
