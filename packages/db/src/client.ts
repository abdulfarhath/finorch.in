import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.ts";

/** One pool per connection string. APP_DATABASE_URL = app role (RLS applies). */
export const createDb = (url: string) => drizzle(new pg.Pool({ connectionString: url }), { schema });
export type Db = ReturnType<typeof createDb>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Runs `fn` in one transaction with `app.user_id` set, so RLS shows only this user's rows. */
export const withUser = <T>(db: Db, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> =>
  db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
    return fn(tx);
  });

/** The only way to replace a vault ciphertext (the app role has no UPDATE on pii_vault). */
export const vaultSetCiphertext = (tx: Tx, token: string, ciphertext: string, dataKeyId: string) =>
  tx.execute(sql`select vault_set_ciphertext(${token}::uuid, ${ciphertext}, ${dataKeyId})`);
