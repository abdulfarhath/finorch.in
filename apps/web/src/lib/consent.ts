import { clients, consents, desc, eq, type Tx } from "@orchesh/db";

export const CONSENT_VERSION = "v1";

export class ConsentError extends Error {}

/** Latest consent row of a client, or undefined. */
export async function latestConsent(tx: Tx, clientId: string) {
  const [c] = await tx.select().from(consents).where(eq(consents.clientId, clientId))
    .orderBy(desc(consents.signedAt)).limit(1);
  return c;
}

/**
 * Run gate (docs/10: run blocked without consent). Call inside the transaction that creates a run.
 * Throws ConsentError when the client is missing, restricted (docs/11 L7) or has no consent record.
 */
export async function assertConsent(tx: Tx, clientId: string): Promise<void> {
  const [c] = await tx.select({ restricted: clients.restricted }).from(clients).where(eq(clients.id, clientId));
  if (!c) throw new ConsentError("Client not found.");
  if (c.restricted) throw new ConsentError("This client is restricted. Runs are blocked.");
  if (!(await latestConsent(tx, clientId))) throw new ConsentError("No consent recorded for this client. Record consent before a run.");
}
