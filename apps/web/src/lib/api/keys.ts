/**
 * #15 (D-api1): per-user API keys. A key is `fo_<prefix 8>_<secret 43>` (256 random bits); it is shown ONCE at create
 * and only its sha256 is stored (the same rule as extension device tokens, lib/device.ts). The prefix is the public id
 * shown in the list. A key carries scopes (contract.ts API_SCOPES); revoke is a soft stop (revoked_at), never a delete,
 * so the audit and the runs it started keep their link.
 *
 * Lookup: an API caller has no session, so the hash lookup runs on the jobs pool (cross-user, like requireDevice);
 * everything after it runs under RLS as the key's owner (withUser).
 */
import { randomBytes, randomInt } from "node:crypto";
import { and, desc, eq, isNull, publicApiKeys, uuidv7, type Tx } from "@orchesh/db";
import { API_KEY_RE, zApiKeyCreate, type ApiScope } from "./contract";
import { sha256Hex } from "../device";
import { auditAs } from "../audit";

const PREFIX_ALPHABET = "abcdefghijkmnopqrstuvwxyz23456789"; // no l/1/0 to read it out

/** A new key, its public prefix and its hash. The key itself leaves this function only to be shown once. */
export function newApiKey(): { key: string; prefix: string; hash: string } {
  const prefix = Array.from({ length: 8 }, () => PREFIX_ALPHABET[randomInt(PREFIX_ALPHABET.length)]).join("");
  const key = `fo_${prefix}_${randomBytes(32).toString("base64url")}`;
  return { key, prefix, hash: sha256Hex(key) };
}

export type ApiKeyInfo = {
  id: string; name: string; prefix: string; scopes: ApiScope[]; createdAt: Date; lastUsedAt: Date | null; revokedAt: Date | null;
};

const info = {
  id: publicApiKeys.id, name: publicApiKeys.name, prefix: publicApiKeys.prefix, scopes: publicApiKeys.scopes,
  createdAt: publicApiKeys.createdAt, lastUsedAt: publicApiKeys.lastUsedAt, revokedAt: publicApiKeys.revokedAt,
};

/** A user may hold this many live keys. */
export const MAX_LIVE_KEYS = 20;

export class ApiKeyError extends Error {}

/** Creates a key for the tx's user. Returns the key ONCE (the caller shows it and forgets it). */
export async function createApiKey(tx: Tx, userId: string, input: unknown): Promise<{ key: string; info: ApiKeyInfo }> {
  const p = zApiKeyCreate.safeParse(input);
  if (!p.success) throw new ApiKeyError(p.error.issues[0]?.message ?? "Invalid key.");
  const live = await tx.select({ id: publicApiKeys.id }).from(publicApiKeys).where(isNull(publicApiKeys.revokedAt));
  if (live.length >= MAX_LIVE_KEYS) throw new ApiKeyError(`At most ${MAX_LIVE_KEYS} keys. Revoke one first.`);
  const { key, prefix, hash } = newApiKey();
  const [row] = await tx.insert(publicApiKeys).values({ id: uuidv7(), userId, name: p.data.name, prefix, keyHash: hash, scopes: p.data.scopes })
    .returning(info);
  await auditAs(tx, { userId, actor: "user" }, "api_key.create", row!.id, `${prefix} · ${p.data.scopes.join(" ")}`);
  return { key, info: { ...row!, scopes: row!.scopes as ApiScope[] } };
}

/** The tx user's keys, newest first (RLS). Never the hash. */
export async function listApiKeys(tx: Tx): Promise<ApiKeyInfo[]> {
  const rows = await tx.select(info).from(publicApiKeys).orderBy(desc(publicApiKeys.createdAt));
  return rows.map((r) => ({ ...r, scopes: r.scopes as ApiScope[] }));
}

/** Revokes one of the tx user's keys (RLS: another user's id is not found). True when it was live. */
export async function revokeApiKey(tx: Tx, userId: string, id: string): Promise<boolean> {
  const [row] = await tx.update(publicApiKeys).set({ revokedAt: new Date() })
    .where(and(eq(publicApiKeys.id, id), isNull(publicApiKeys.revokedAt))).returning({ prefix: publicApiKeys.prefix });
  if (row) await auditAs(tx, { userId, actor: "user" }, "api_key.revoke", id, row.prefix);
  return !!row;
}

export type ApiCaller = { keyId: string; userId: string; prefix: string; scopes: ApiScope[]; ratePerMin: number; lastUsedAt: Date | null };

/** `Authorization: Bearer <key>` -> the key string when it has the key's shape, else null. */
export function bearerKey(req: Request): string | null {
  const m = /^bearer +(\S+)$/i.exec(req.headers.get("authorization") ?? "");
  return m?.[1] && API_KEY_RE.test(m[1]) ? m[1] : null;
}

/** Looks a key up by its hash (jobs pool: no user yet). Null = unknown or revoked. */
export async function findCaller(
  lookup: (hash: string) => Promise<(Omit<ApiCaller, "keyId" | "scopes"> & { id: string; scopes: string[]; revokedAt: Date | null }) | undefined>,
  key: string,
): Promise<ApiCaller | null> {
  const row = await lookup(sha256Hex(key));
  if (!row || row.revokedAt) return null;
  return { keyId: row.id, userId: row.userId, prefix: row.prefix, scopes: row.scopes as ApiScope[], ratePerMin: row.ratePerMin, lastUsedAt: row.lastUsedAt };
}

/** last_used_at is written at most once a minute per key (no write per request). */
export const LAST_USED_EVERY_MS = 60_000;
export const lastUsedDue = (last: Date | null, now: Date) => !last || now.getTime() - last.getTime() >= LAST_USED_EVERY_MS;
