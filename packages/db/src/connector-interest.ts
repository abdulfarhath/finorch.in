/**
 * D-156 connectors: the user's "notify me" notes (one row per user and connector). The caller checks the id against
 * the catalog (packages/shared/src/connectors.ts); this store checks its shape again before it writes. RLS
 * (owner_only on user_id, migration 0016) keeps each user's rows to that user.
 * D-169: the page no longer has "notify me"; the table and this store stay (no migration), not exported from the
 * package index until a feature needs them again.
 */
import { and, eq } from "drizzle-orm";
import type { Tx } from "./client.ts";
import { connectorInterest } from "./schema.ts";

const ID = /^[a-z0-9-]{2,40}$/;

/** The connector ids this user asked to hear about. */
export async function listConnectorInterest(tx: Tx): Promise<string[]> {
  return (await tx.select({ connector: connectorInterest.connector }).from(connectorInterest)).map((r) => r.connector);
}

/** Adds the note, or takes it away when it is there. Returns whether the note is on now. */
export async function toggleConnectorInterest(tx: Tx, userId: string, connector: string): Promise<boolean> {
  if (!ID.test(connector)) throw new Error("bad connector id");
  const [had] = await tx.select({ id: connectorInterest.id }).from(connectorInterest)
    .where(and(eq(connectorInterest.userId, userId), eq(connectorInterest.connector, connector))).limit(1);
  if (had) {
    await tx.delete(connectorInterest).where(eq(connectorInterest.id, had.id));
    return false;
  }
  await tx.insert(connectorInterest).values({ userId, connector }).onConflictDoNothing();
  return true;
}
