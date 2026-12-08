import { AsyncLocalStorage } from "node:async_hooks";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.ts";

/** One pool per connection string. APP_DATABASE_URL = app role (RLS applies). */
export const createDb = (url: string) => drizzle(new pg.Pool({ connectionString: url }), { schema });
export type Db = ReturnType<typeof createDb>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const commitHooks = new AsyncLocalStorage<Array<() => unknown>>();

/**
 * Runs `fn` once the CURRENT `withUser` transaction has COMMITTED (never when it rolls back). It is how a real side effect (a
 * mail, a web call) is kept out of the transaction. `fn` is started after the commit and not awaited by `withUser`
 * (a failure is logged by name only). Returns false when no `withUser` transaction is open here: the caller then uses its
 * own fallback.
 */
export function afterCommit(fn: () => unknown): boolean {
  const hooks = commitHooks.getStore();
  if (!hooks) return false;
  hooks.push(fn);
  return true;
}

/** Runs `fn` in one transaction with `app.user_id` set, so RLS shows only this user's rows. Hooks of `afterCommit` run after the commit. */
export const withUser = async <T>(db: Db, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> => {
  const hooks: Array<() => unknown> = [];
  const out = await commitHooks.run(hooks, () =>
    db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
      return fn(tx);
    }));
  for (const h of hooks) {
    void Promise.resolve().then(h).catch((e: unknown) => console.error("after-commit hook failed:", e instanceof Error ? e.name : typeof e));
  }
  return out;
};

/** The only way to replace a vault ciphertext (the app role has no UPDATE on pii_vault). */
export const vaultSetCiphertext = (tx: Tx, token: string, ciphertext: string, dataKeyId: string) =>
  tx.execute(sql`select vault_set_ciphertext(${token}::uuid, ${ciphertext}, ${dataKeyId})`);
