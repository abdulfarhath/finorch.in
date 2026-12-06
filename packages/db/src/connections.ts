/**
 * C1 (D-conn1): the user's linked apps (`connections`) and the connector "send" calls that wait for a Yes
 * (`connector_calls`). Every function takes the caller's RLS transaction (withUser / withRequestUser): a user sees and
 * writes only own rows (owner_only, migration 0017); a new row's user_id is the transaction's `app_user_id()`.
 *
 * PRIVACY (R2): the token set is sealed here (vault envelope, aad = the row id) and opened only by `openTokens`, which
 * only apps/web/src/lib/connections/tokens.ts calls. Nothing here logs or returns a token in a list.
 */
import { and, eq, sql } from "drizzle-orm";
import { CONNECTION_STATUSES, PROVIDER_RE, zTokenSet, type ConnectionStatus, type TokenSet } from "@orchesh/shared";
import { decryptField, encrypt, keyProviderFromEnv } from "@orchesh/vault";
import type { Tx } from "./client.ts";
import { connections, connectorCalls } from "./schema.ts";
import { uuidv7 } from "./uuidv7.ts";

const sealedOf = (text: string): { ciphertext: string; dataKeyId: string } => {
  const j = JSON.parse(text) as { ciphertext?: unknown; dataKeyId?: unknown };
  if (typeof j.ciphertext !== "string" || typeof j.dataKeyId !== "string") throw new Error("bad sealed token");
  return { ciphertext: j.ciphertext, dataKeyId: j.dataKeyId };
};
const LABEL_MAX = 120;

/** A linked app without its token. */
export interface ConnectionInfo {
  id: string;
  provider: string;
  status: ConnectionStatus;
  scopes: string[];
  accountLabel: string | null;
  config: Record<string, unknown> | null;
  lastUsedAt: Date | null;
}
/** A linked app with its sealed token (for tokens.ts only). */
export type ConnectionRow = ConnectionInfo & { tokenCiphertext: string };

const checkProvider = (provider: string) => {
  if (!PROVIDER_RE.test(provider)) throw new Error("bad provider id");
};

const info = {
  id: connections.id, provider: connections.provider, status: connections.status, scopes: connections.scopes,
  accountLabel: connections.accountLabel, config: connections.config, lastUsedAt: connections.lastUsedAt,
};

/** Seals a token set for the row `rowId` (aad = row id). */
export async function sealTokens(rowId: string, tokens: TokenSet): Promise<string> {
  return JSON.stringify(await encrypt(keyProviderFromEnv(), JSON.stringify(zTokenSet.parse(tokens)), rowId));
}

/** Opens a row's token set. The only place a connector token becomes plain text again. */
export async function openTokens(row: { id: string; tokenCiphertext: string }): Promise<TokenSet> {
  const plain = await decryptField(keyProviderFromEnv(), sealedOf(row.tokenCiphertext), row.id);
  return zTokenSet.parse(JSON.parse(plain));
}

export async function getConnection(tx: Tx, provider: string): Promise<ConnectionRow | null> {
  checkProvider(provider);
  const [r] = await tx.select({ ...info, tokenCiphertext: connections.tokenCiphertext }).from(connections)
    .where(eq(connections.provider, provider)).limit(1);
  return r ?? null;
}

export async function listConnections(tx: Tx): Promise<ConnectionInfo[]> {
  return tx.select(info).from(connections).orderBy(connections.provider);
}

/**
 * Saves the tokens of a link (new or again): status back to `connected`. The row keeps its id when it exists, so
 * the aad stays the row id. `config` (C4) is replaced only when given.
 */
export async function saveTokens(
  tx: Tx, provider: string, tokens: TokenSet,
  meta: { scopes: readonly string[]; accountLabel: string | null; config?: Record<string, unknown> },
): Promise<string> {
  checkProvider(provider);
  const label = meta.accountLabel ? meta.accountLabel.replace(/\s+/g, " ").trim().slice(0, LABEL_MAX) || null : null;
  const scopes = meta.scopes.map((s) => s.slice(0, 300)).slice(0, 50);
  const [old] = await tx.select({ id: connections.id }).from(connections).where(eq(connections.provider, provider)).limit(1);
  const id = old?.id ?? uuidv7();
  const tokenCiphertext = await sealTokens(id, tokens);
  if (old) {
    await tx.update(connections).set({
      tokenCiphertext, scopes, accountLabel: label, status: "connected", ...(meta.config ? { config: meta.config } : {}),
    }).where(eq(connections.id, id));
  } else {
    await tx.insert(connections).values({
      id, userId: sql`app_user_id()`, provider, tokenCiphertext, scopes, accountLabel: label, status: "connected",
      ...(meta.config ? { config: meta.config } : {}),
    });
  }
  return id;
}

/** Replaces the sealed token set only (a refresh): status back to `connected`. */
export async function replaceTokens(tx: Tx, row: { id: string }, tokens: TokenSet): Promise<void> {
  await tx.update(connections).set({ tokenCiphertext: await sealTokens(row.id, tokens), status: "connected" })
    .where(eq(connections.id, row.id));
}

export async function setStatus(tx: Tx, provider: string, status: ConnectionStatus): Promise<void> {
  checkProvider(provider);
  if (!CONNECTION_STATUSES.includes(status)) throw new Error("bad status");
  await tx.update(connections).set({ status }).where(eq(connections.provider, provider));
}

/** C4: the provider's settings (no secrets). */
export async function setConnectionConfig(tx: Tx, provider: string, config: Record<string, unknown>): Promise<void> {
  checkProvider(provider);
  await tx.update(connections).set({ config }).where(eq(connections.provider, provider));
}

export async function touchConnection(tx: Tx, provider: string): Promise<void> {
  await tx.update(connections).set({ lastUsedAt: new Date() }).where(eq(connections.provider, provider));
}

/** Removes the link. True when there was one. */
export async function deleteConnection(tx: Tx, provider: string): Promise<boolean> {
  checkProvider(provider);
  const gone = await tx.delete(connections).where(eq(connections.provider, provider)).returning({ id: connections.id });
  return gone.length > 0;
}

// ── connector "send" calls waiting for the user's Yes (D-cc2) ───────────────

export interface ConnectorCall { id: string; chatId: string; sessionId: string; runId: string | null; tool: string; input: unknown }

export async function createConnectorCall(
  tx: Tx, c: { chatId: string; sessionId: string; runId?: string | null; tool: string; input: unknown },
): Promise<string> {
  const id = uuidv7();
  await tx.insert(connectorCalls).values({
    id, userId: sql`app_user_id()`, chatId: c.chatId, sessionId: c.sessionId, runId: c.runId ?? null, tool: c.tool, input: c.input,
  });
  return id;
}

/** Takes a pending call of this chat ONCE (pending -> running). null: unknown, another chat, or answered already. */
export async function claimConnectorCall(tx: Tx, id: string, chatId: string): Promise<ConnectorCall | null> {
  const [r] = await tx.update(connectorCalls).set({ status: "running" })
    .where(and(eq(connectorCalls.id, id), eq(connectorCalls.chatId, chatId), eq(connectorCalls.status, "pending")))
    .returning({ id: connectorCalls.id, chatId: connectorCalls.chatId, sessionId: connectorCalls.sessionId, runId: connectorCalls.runId, tool: connectorCalls.tool, input: connectorCalls.input });
  return r ?? null;
}

/** "No": a pending call of this chat closes without running. False: it was not pending. */
export async function declineConnectorCall(tx: Tx, id: string, chatId: string): Promise<boolean> {
  const r = await tx.update(connectorCalls).set({ status: "declined" })
    .where(and(eq(connectorCalls.id, id), eq(connectorCalls.chatId, chatId), eq(connectorCalls.status, "pending")))
    .returning({ id: connectorCalls.id });
  return r.length > 0;
}

export async function finishConnectorCall(tx: Tx, id: string, status: "done" | "failed"): Promise<void> {
  await tx.update(connectorCalls).set({ status }).where(eq(connectorCalls.id, id));
}
