/**
 * Feature #12 (migration 0034): the user's password-manager login sources. Every function takes the caller's RLS
 * transaction (withUser / withRequestUser): a user reads and writes only own rows (owner_only); a new row's user_id is
 * the transaction's `app_user_id()`, so another user's token can never be read, used or replaced.
 *
 * PRIVACY (R2): the credentials are sealed here (vault envelope, aad = "pm:<row id>:<provider>") and opened only by
 * `openPmSecret`, which only apps/web/src/lib/pwmgr/source.ts calls for a login fill or a test. Nothing here logs or
 * returns a credential in a list. Disconnect deletes the row (the sealed token goes with it).
 */
import { eq, sql } from "drizzle-orm";
import { decryptField, encrypt, keyProviderFromEnv } from "@orchesh/vault";
import type { Tx } from "./client.ts";
import { passwordSources, users, type UserSettings } from "./schema.ts";
import { uuidv7 } from "./uuidv7.ts";

export const PM_SOURCE_PROVIDERS = ["bitwarden", "1password"] as const;
export type PmSourceProvider = (typeof PM_SOURCE_PROVIDERS)[number];
export type LoginSource = NonNullable<UserSettings["loginSource"]>;

/** A source without its credentials (safe for a list or the screen). */
export interface PmSourceInfo {
  id: string;
  provider: PmSourceProvider;
  status: "connected" | "error";
  accountLabel: string | null;
  config: Record<string, string>;
  lastUsedAt: Date | null;
  lastCheckedAt: Date | null;
}
export type PmSourceRow = PmSourceInfo & { tokenCiphertext: string };

const SECRET_MAX = 8192;
const LABEL_MAX = 120;
const CONFIG_MAX = 2048;

const checkProvider = (p: string): PmSourceProvider => {
  if (!(PM_SOURCE_PROVIDERS as readonly string[]).includes(p)) throw new Error("bad password source");
  return p as PmSourceProvider;
};
const aadOf = (id: string, provider: string) => `pm:${id}:${provider}`;

const info = {
  id: passwordSources.id, provider: passwordSources.provider, status: passwordSources.status, accountLabel: passwordSources.accountLabel,
  config: passwordSources.config, lastUsedAt: passwordSources.lastUsedAt, lastCheckedAt: passwordSources.lastCheckedAt,
};

/** Only short string settings are kept in plain jsonb (never a secret: the adapter's parseConnect splits them). */
function cleanConfig(c: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(c).slice(0, 10)) {
    if (/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/.test(k) && typeof v === "string") out[k] = v.slice(0, CONFIG_MAX);
  }
  return out;
}

/** Connects (or connects again) one manager: the credentials are sealed with the row's id; status back to connected. */
export async function savePmSource(
  tx: Tx, provider: string, secret: Record<string, string>, meta: { config: Record<string, string>; label: string | null },
): Promise<string> {
  const p = checkProvider(provider);
  const plain = JSON.stringify(secret);
  if (plain.length > SECRET_MAX) throw new Error("password source secret too long");
  const [old] = await tx.select({ id: passwordSources.id }).from(passwordSources).where(eq(passwordSources.provider, p)).limit(1);
  const id = old?.id ?? uuidv7();
  const tokenCiphertext = JSON.stringify(await encrypt(keyProviderFromEnv(), plain, aadOf(id, p)));
  const accountLabel = meta.label ? meta.label.replace(/\s+/g, " ").trim().slice(0, LABEL_MAX) || null : null;
  const config = cleanConfig(meta.config);
  if (old) {
    await tx.update(passwordSources).set({ tokenCiphertext, accountLabel, config, status: "connected", lastCheckedAt: new Date() })
      .where(eq(passwordSources.id, id));
  } else {
    await tx.insert(passwordSources).values({
      id, userId: sql`app_user_id()`, provider: p, tokenCiphertext, accountLabel, config, status: "connected", lastCheckedAt: new Date(),
    });
  }
  return id;
}

export async function listPmSources(tx: Tx): Promise<PmSourceInfo[]> {
  return (await tx.select(info).from(passwordSources).orderBy(passwordSources.provider)) as PmSourceInfo[];
}

/** One source with its sealed credentials (for apps/web/src/lib/pwmgr/source.ts only). */
export async function getPmSource(tx: Tx, provider: string): Promise<PmSourceRow | null> {
  const p = checkProvider(provider);
  const [r] = await tx.select({ ...info, tokenCiphertext: passwordSources.tokenCiphertext }).from(passwordSources)
    .where(eq(passwordSources.provider, p)).limit(1);
  return (r as PmSourceRow | undefined) ?? null;
}

/** Opens a row's credentials. The only place a password-manager token becomes plain text again. */
export async function openPmSecret(row: { id: string; provider: string; tokenCiphertext: string }): Promise<Record<string, string>> {
  const j = JSON.parse(row.tokenCiphertext) as { ciphertext?: unknown; dataKeyId?: unknown };
  if (typeof j.ciphertext !== "string" || typeof j.dataKeyId !== "string") throw new Error("bad sealed password source");
  const plain = await decryptField(keyProviderFromEnv(), { ciphertext: j.ciphertext, dataKeyId: j.dataKeyId }, aadOf(row.id, row.provider));
  const o = JSON.parse(plain) as unknown;
  if (!o || typeof o !== "object" || Array.isArray(o) || Object.values(o).some((v) => typeof v !== "string")) throw new Error("bad password source secret");
  return o as Record<string, string>;
}

/** Disconnect: the row and its sealed credentials are deleted. True when there was one. */
export async function deletePmSource(tx: Tx, provider: string): Promise<boolean> {
  const p = checkProvider(provider);
  const gone = await tx.delete(passwordSources).where(eq(passwordSources.provider, p)).returning({ id: passwordSources.id });
  return gone.length > 0;
}

export async function setPmStatus(tx: Tx, provider: string, status: "connected" | "error", label?: string): Promise<void> {
  const p = checkProvider(provider);
  await tx.update(passwordSources).set({
    status, lastCheckedAt: new Date(), ...(label ? { accountLabel: label.replace(/\s+/g, " ").trim().slice(0, LABEL_MAX) } : {}),
  }).where(eq(passwordSources.provider, p));
}

export async function touchPmSource(tx: Tx, provider: string): Promise<void> {
  const p = checkProvider(provider);
  await tx.update(passwordSources).set({ lastUsedAt: new Date() }).where(eq(passwordSources.provider, p));
}

/** Which source wins at a login (users.settings.loginSource). Absent = the vault. */
export async function getLoginSource(tx: Tx, userId: string): Promise<LoginSource> {
  const [row] = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, userId)).limit(1);
  return row?.settings?.loginSource === "password_manager" ? "password_manager" : "vault";
}

export async function setLoginSource(tx: Tx, userId: string, v: LoginSource): Promise<void> {
  if (v !== "vault" && v !== "password_manager") throw new Error("bad login source");
  const [row] = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, userId)).limit(1);
  if (!row) throw new Error("no user");
  await tx.update(users).set({ settings: { ...row.settings, loginSource: v } }).where(eq(users.id, userId));
}
