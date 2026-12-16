import { AsyncLocalStorage } from "node:async_hooks";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.ts";

/** One pool per connection string. APP_DATABASE_URL = app role (RLS applies). */
export const createDb = (url: string) => drizzle(new pg.Pool({ connectionString: url }), { schema });
export type Db = ReturnType<typeof createDb>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * The hooks of one `withUser` transaction. `open` is false once it ended (commit OR rollback): a late hook is refused.
 * `fns` run after a commit only; `ends` (P7) run after the transaction ended either way and get the pool it ran on.
 */
interface CommitStore { fns: Array<() => unknown>; ends: Array<(db: Db) => unknown>; open: boolean }
const commitHooks = new AsyncLocalStorage<CommitStore>();

/**
 * Runs `fn` once the CURRENT `withUser` transaction has COMMITTED (never when it rolls back). It is how a real side effect (a
 * mail, a web call) is kept out of the transaction. `fn` is started after the commit and not awaited by `withUser`
 * (a failure is logged by name only). Returns false when no `withUser` transaction is open here: the caller then uses its
 * own fallback, also when the transaction has already committed or rolled back (the context can outlive it in a timer).
 * A hook registered inside a SAVEPOINT (a nested `tx.transaction`) that is rolled back still runs when the outer transaction
 * commits: the savepoint is not tracked. Callers must therefore check their own state when the hook runs (the workflow send
 * claims its row first and sends nothing when the row is no longer in the state the hook expects).
 */
export function afterCommit(fn: () => unknown): boolean {
  const store = commitHooks.getStore();
  if (!store?.open) return false; // none open, or it ended already (async work that outlived it): the caller falls back
  store.fns.push(fn);
  return true;
}

/**
 * P7 (credits plan): runs `fn(db)` once the CURRENT `withUser` transaction has ENDED, committed or rolled back, with the pool
 * the transaction ran on, so `fn` can write on its own connection (a fresh `withUser`). It is how a record that must outlive a
 * rollback is kept (an ai_usage row: a rolled-back step still costs tokens). `fn` must be idempotent: after a commit the row is
 * usually there already (and after a rolled-back SAVEPOINT inside a committed transaction it is not). Started after the end, not
 * awaited (a failure is logged by name only). false: no `withUser` transaction is open here (nothing is kept for later).
 */
export function afterTxEnd(fn: (db: Db) => unknown): boolean {
  const store = commitHooks.getStore();
  if (!store?.open) return false;
  store.ends.push(fn);
  return true;
}

/** Runs `fn` in one transaction with `app.user_id` set, so RLS shows only this user's rows. Hooks of `afterCommit` run after the commit. */
export const withUser = async <T>(db: Db, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> => {
  const store: CommitStore = { fns: [], ends: [], open: true };
  let out: T;
  try {
    out = await commitHooks.run(store, () =>
      db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
        return fn(tx);
      }));
  } finally {
    store.open = false; // committed or rolled back: no more hooks
    // P7: end hooks run on commit AND rollback, outside the transaction's async context (a new withUser opens its own).
    for (const h of store.ends) {
      void commitHooks.exit(() => Promise.resolve().then(() => h(db))).catch((e: unknown) => console.error("tx-end hook failed:", e instanceof Error ? e.name : typeof e));
    }
  }
  for (const h of store.fns) {
    void Promise.resolve().then(h).catch((e: unknown) => console.error("after-commit hook failed:", e instanceof Error ? e.name : typeof e));
  }
  return out;
};

/** The only way to replace a vault ciphertext (the app role has no UPDATE on pii_vault). */
export const vaultSetCiphertext = (tx: Tx, token: string, ciphertext: string, dataKeyId: string) =>
  tx.execute(sql`select vault_set_ciphertext(${token}::uuid, ${ciphertext}, ${dataKeyId})`);
