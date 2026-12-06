/**
 * C1 (D-conn1): the user's linked apps (`connections`) and the connector "send" calls that wait for a Yes
 * (`connector_calls`). Every function takes the caller's RLS transaction (withUser / withRequestUser): a user sees and
 * writes only own rows (owner_only, migration 0017); a new row's user_id is the transaction's `app_user_id()`.
 *
 * PRIVACY (R2): the token set is sealed here (vault envelope, aad = the row id) and opened only by `openTokens`, which
 * only apps/web/src/lib/connections/tokens.ts calls. Nothing here logs or returns a token in a list.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { CONNECTION_STATUSES, PROVIDER_RE, zTokenSet, type ConnectionStatus, type TokenSet } from "@orchesh/shared";
import { decryptField, encrypt, keyProviderFromEnv } from "@orchesh/vault";
import type { Tx } from "./client.ts";
import { connections, connectorCalls, sessionFiles, sessionValues } from "./schema.ts";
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

/**
 * One link with its sealed token. `forUpdate` (D-rev13): locks the row until the transaction ends, so two refreshes
 * of the same link run one after the other (the second sees the first one's new token).
 */
export async function getConnection(tx: Tx, provider: string, o: { forUpdate?: boolean } = {}): Promise<ConnectionRow | null> {
  checkProvider(provider);
  const q = tx.select({ ...info, tokenCiphertext: connections.tokenCiphertext }).from(connections)
    .where(eq(connections.provider, provider)).limit(1);
  const [r] = o.forUpdate ? await q.for("update") : await q;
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

export interface ConnectorCall {
  id: string; chatId: string; sessionId: string; runId: string | null; tool: string; input: unknown;
  /** D-rev13: name -> the value's hash when the approve card was posted. */
  valueStamps: Record<string, string> | null;
}

/** D-rev13: a pending send call older than this is closed as `expired` when someone presses Yes. */
export const CALL_TTL_MS = 30 * 60_000;

export async function createConnectorCall(
  tx: Tx, c: { chatId: string; sessionId: string; runId?: string | null; tool: string; input: unknown; valueStamps?: Record<string, string> },
): Promise<string> {
  const id = uuidv7();
  await tx.insert(connectorCalls).values({
    id, userId: sql`app_user_id()`, chatId: c.chatId, sessionId: c.sessionId, runId: c.runId ?? null, tool: c.tool, input: c.input,
    valueStamps: c.valueStamps ?? null,
  });
  return id;
}

/**
 * Takes a pending call of this chat ONCE (pending -> running). null: unknown, another chat, or answered already.
 * "expired" (D-rev13): it waited more than 30 minutes; it is closed as `expired` and never runs.
 */
export async function claimConnectorCall(tx: Tx, id: string, chatId: string, now = Date.now()): Promise<ConnectorCall | "expired" | null> {
  const open = and(eq(connectorCalls.id, id), eq(connectorCalls.chatId, chatId), eq(connectorCalls.status, "pending"));
  const [c] = await tx.select({ createdAt: connectorCalls.createdAt }).from(connectorCalls).where(open).limit(1);
  if (!c) return null;
  if (now - c.createdAt.getTime() > CALL_TTL_MS) {
    const gone = await tx.update(connectorCalls).set({ status: "expired" }).where(open).returning({ id: connectorCalls.id });
    return gone.length ? "expired" : null;
  }
  const [r] = await tx.update(connectorCalls).set({ status: "running" }).where(open)
    .returning({
      id: connectorCalls.id, chatId: connectorCalls.chatId, sessionId: connectorCalls.sessionId, runId: connectorCalls.runId,
      tool: connectorCalls.tool, input: connectorCalls.input, valueStamps: connectorCalls.valueStamps,
    });
  return r ?? null;
}

/** "No": a pending call of this chat closes without running. False: it was not pending. */
export async function declineConnectorCall(tx: Tx, id: string, chatId: string): Promise<boolean> {
  const r = await tx.update(connectorCalls).set({ status: "declined" })
    .where(and(eq(connectorCalls.id, id), eq(connectorCalls.chatId, chatId), eq(connectorCalls.status, "pending")))
    .returning({ id: connectorCalls.id });
  return r.length > 0;
}

/** The end of a running call. A call left `running` (the server stopped mid-send) is never taken again. */
export async function finishConnectorCall(tx: Tx, id: string, status: "done" | "failed"): Promise<void> {
  await tx.update(connectorCalls).set({ status }).where(and(eq(connectorCalls.id, id), eq(connectorCalls.status, "running")));
}

/**
 * D-rev13: the label and a stamp (the hash kept at write time: session_values.text_hash, session_files.sha256) of
 * each named value / file of the session. Never a value. A name with no value is left out.
 */
export async function valueStamps(tx: Tx, sessionId: string, names: readonly string[]): Promise<Map<string, { label: string; stamp: string }>> {
  const out = new Map<string, { label: string; stamp: string }>();
  const vals = names.filter((n) => n.startsWith("session."));
  const files = names.filter((n) => n.startsWith("file."));
  if (vals.length) {
    const rows = await tx.select({ name: sessionValues.name, label: sessionValues.label, stamp: sessionValues.textHash }).from(sessionValues)
      .where(and(eq(sessionValues.sessionId, sessionId), inArray(sessionValues.name, vals)));
    for (const r of rows) out.set(r.name, { label: r.label, stamp: r.stamp });
  }
  if (files.length) {
    const rows = await tx.select({ name: sessionFiles.name, label: sessionFiles.fileName, stamp: sessionFiles.sha256 }).from(sessionFiles)
      .where(and(eq(sessionFiles.sessionId, sessionId), inArray(sessionFiles.name, files)));
    for (const r of rows) out.set(r.name, { label: r.label, stamp: r.stamp });
  }
  return out;
}
