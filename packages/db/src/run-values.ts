/**
 * CORE2-1 (SPEC-5 §5.1, D-core2-10): order-scoped values. A run's task inputs (`session.contact` = "chinnu") live in
 * `run_values` with that run only; the user's long-lived values (`profile.pan`) live in `profile_values`. No run reads
 * another run's values (V-2) except a retry, which copies them (V-4); nothing writes a run value into the profile (V-5).
 *
 * Resolution when a step needs `session.x` (V-3): the run's own value, then the recipe's default for the name, then the
 * profile value `profile.x`, else nothing (the caller asks the user). `session.run_id` and `session.today` are reserved
 * built-ins (V-6): code gives them, nobody stores them.
 *
 * PRIVACY (R2, R3): a value is plaintext only on its way in (`putRunValue`, `putProfileValue`: encrypted at once, two
 * hashes taken), in `readRunValueForTyping` (THE decrypt for the one act that types it now) and inside
 * `copyRunValues` (decrypted and sealed again under a new vault token for the retried run; it never leaves the
 * function). Every other reader gets names, labels, sources, checks and hashes. Nothing here logs a value.
 */
import { and, asc, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { FIELD_VALIDATORS, isSecretName, isSessionValueName, labelOfName, textHoldsValue, validatorOfName } from "@orchesh/shared";
import { textHash } from "@orchesh/snapshot";
import { decryptField, encrypt, keyProviderFromEnv } from "@orchesh/vault";
import { vaultSetCiphertext, type Db, type Tx } from "./client.ts";
import {
  SESSION_RETENTION_DAYS, chatValues, piiVault, profileValues, runValues, runs, sessionValues, workSessions, type ChatValueSource, type ProfileValueSource,
  type RunValueSource,
} from "./schema.ts";
import { uuidv7 } from "./uuidv7.ts";
import { SessionError, bindHash } from "./work-sessions.ts";

const VALUE_MAX = 4096;
const LABEL_MAX = 120;
/**
 * Title of the user's one profile work session (holds the profile values' vault rows; never expires). A label only:
 * CORE2-1b (0022) finds that session by `kind = 'profile'`, never by its title (an order "profile" may title a session).
 */
export const PROFILE_SESSION_TITLE = "profile";

// ── Names ──────────────────────────────────────────────────────────────────

export const PROFILE_VALUE_RE = /^profile\.[a-z][a-z0-9_]{0,59}$/;
export const isProfileValueName = (n: string) => PROFILE_VALUE_RE.test(n);
/** V-6: reserved names code gives (the run's id, today's date in India); never stored, never asked. */
export const BUILT_IN_VALUES = ["session.run_id", "session.today"] as const;
export const isBuiltInValue = (n: string) => (BUILT_IN_VALUES as readonly string[]).includes(n);
/** `session.pan` -> `profile.pan` (and `profile.pan` stays). */
export const profileNameOf = (n: string) => n.replace(/^session\./, "profile.");
/** `profile.pan` -> `session.pan`: the name a step or the AI uses. */
export const sessionNameOf = (n: string) => n.replace(/^profile\./, "session.");

const todayInIndia = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const BUILT_IN_LABEL: Record<(typeof BUILT_IN_VALUES)[number], string> = { "session.run_id": "Run id", "session.today": "Today's date" };
const builtInValue = (name: string, runId: string) => (name === "session.run_id" ? runId : todayInIndia());

function checked(name: string, raw: string): { value: string; valid: boolean } {
  const value = raw.trim();
  if (!value || value.length > VALUE_MAX) throw new SessionError("bad_value", "The value is empty or too long.");
  const v = validatorOfName(sessionNameOf(name));
  return { value, valid: v ? FIELD_VALIDATORS[v].safeParse(value).success : true };
}

// ── The profile work session (vault rows of profile values; the user's value salt) ──

/**
 * The user's one profile work session, made on first use: `kind` profile (CORE2-1b: unambiguous; the title is a
 * label), `delete_after` far away (the retention sweep never takes it; `defaultWorkSession` skips it). Its
 * `bind_salt` is the user's VALUE SALT: the bind hashes of run, chat and profile values all use it, so one
 * `{salt, binds}` list serves a run (CONTRACT.md "Bind hash"). Race-safe: the partial unique index
 * `work_sessions_one_profile` keeps one per user; a second first use at the same time inserts nothing and reads the
 * winner's row.
 */
export async function profileSession(tx: Tx, userId: string): Promise<{ id: string; bindSalt: string }> {
  const find = () => tx.select({ id: workSessions.id, bindSalt: workSessions.bindSalt }).from(workSessions)
    .where(and(eq(workSessions.userId, userId), eq(workSessions.kind, "profile"))).limit(1);
  const [row] = await find();
  if (row) return row;
  const [made] = await tx.insert(workSessions)
    .values({ userId, title: PROFILE_SESSION_TITLE, kind: "profile", deleteAfter: new Date("9999-12-31T00:00:00Z") })
    .onConflictDoNothing({ target: workSessions.userId, where: sql`kind = 'profile'` })
    .returning({ id: workSessions.id, bindSalt: workSessions.bindSalt });
  if (made) return made;
  const [won] = await find();
  if (!won) throw new SessionError("not_found", "Profile session not found.");
  return won;
}

async function runOf(tx: Tx, runId: string): Promise<{ userId: string; sessionId: string }> {
  const [r] = await tx.select({ userId: runs.userId, sessionId: runs.sessionId }).from(runs).where(eq(runs.id, runId)).limit(1);
  if (!r) throw new SessionError("not_found", "Run not found.");
  return r;
}

async function openVault(tx: Tx, token: string): Promise<string | null> {
  const [v] = await tx.select({ ciphertext: piiVault.ciphertext, dataKeyId: piiVault.dataKeyId }).from(piiVault).where(eq(piiVault.token, token)).limit(1);
  if (!v) return null;
  return decryptField(keyProviderFromEnv(), { ciphertext: v.ciphertext, dataKeyId: v.dataKeyId }, token);
}

// ── Run values ─────────────────────────────────────────────────────────────

/**
 * Stores one value of ONE run: encrypted under a new vault token (aad = token) in the run's work session, hashed for
 * the page-text guard and the bind match, checked by the validator its name implies. Replaces the run's value of the
 * same name (an asked one is filled). Never touches another run or the profile (V-2, V-5).
 */
export async function putRunValue(
  tx: Tx,
  v: { userId: string; runId: string; name: string; value: string; source: RunValueSource; label?: string },
): Promise<{ name: string; valid: boolean }> {
  if (!isSessionValueName(v.name) || isBuiltInValue(v.name)) throw new SessionError("bad_name", "A value name must be session.<snake_case>.");
  const { value, valid } = checked(v.name, v.value);
  const run = await runOf(tx, v.runId);
  const salt = (await profileSession(tx, v.userId)).bindSalt;
  const hashes = { textHash: textHash(value), bindHash: bindHash(salt, value) };
  const kp = keyProviderFromEnv();
  const where = and(eq(runValues.runId, v.runId), eq(runValues.name, v.name));
  const [old] = await tx.select({ token: runValues.vaultToken, label: runValues.label }).from(runValues).where(where).limit(1);
  // R2: a label (the caller's, or the asked one it replaces) that holds the value is replaced by the name's own words, so the
  // value never reaches step names, the field map or a recipe.
  const given = v.label?.trim() ? v.label.trim().slice(0, LABEL_MAX) : undefined;
  const kept = given ?? old?.label;
  const label = kept && textHoldsValue(kept, value) ? labelOfName(v.name) : given;
  if (old?.token) {
    const sealed = await encrypt(kp, value, old.token);
    await vaultSetCiphertext(tx, old.token, sealed.ciphertext, sealed.dataKeyId);
    await tx.update(runValues).set({ source: v.source, valid, ...hashes, ...(label ? { label } : {}) }).where(where);
    return { name: v.name, valid };
  }
  const token = uuidv7();
  const sealed = await encrypt(kp, value, token);
  await tx.insert(piiVault).values({ userId: v.userId, sessionId: run.sessionId, token, piiType: v.name, ...sealed });
  if (old) await tx.update(runValues).set({ vaultToken: token, source: v.source, valid, ...hashes, ...(label ? { label } : {}) }).where(where);
  else {
    await tx.insert(runValues).values({
      userId: v.userId, runId: v.runId, name: v.name, label: label ?? labelOfName(v.name), vaultToken: token, source: v.source, valid, ...hashes,
    });
  }
  return { name: v.name, valid };
}

/**
 * An empty value the run asked for (ASK op, a password at a login): the name and label only, no vault row. Does
 * nothing when the run has the name already, or when it is a built-in (code gives those).
 */
export async function addAskedRunValue(tx: Tx, a: { userId: string; runId: string; name: string; label?: string }): Promise<{ name: string; created: boolean }> {
  if (!isSessionValueName(a.name)) throw new SessionError("bad_name", "A value name must be session.<snake_case>.");
  if (isBuiltInValue(a.name)) return { name: a.name, created: false };
  await runOf(tx, a.runId);
  const [old] = await tx.select({ id: runValues.id }).from(runValues).where(and(eq(runValues.runId, a.runId), eq(runValues.name, a.name))).limit(1);
  if (old) return { name: a.name, created: false };
  await tx.insert(runValues).values({
    userId: a.userId, runId: a.runId, name: a.name, label: (a.label?.trim() || labelOfName(a.name)).slice(0, LABEL_MAX), source: "ai_ask", valid: false,
  });
  return { name: a.name, created: true };
}

/**
 * Empties the named values of a run (M12 J4: a password given only for this run, at the run's end): the vault row is
 * deleted, the name and label stay as an asked value. Returns the names that held a value.
 */
export async function clearRunValues(tx: Tx, runId: string, names: string[]): Promise<string[]> {
  if (!names.length) return [];
  const rows = await tx.select({ name: runValues.name, token: runValues.vaultToken }).from(runValues)
    .where(and(eq(runValues.runId, runId), inArray(runValues.name, names), isNotNull(runValues.vaultToken)));
  for (const r of rows) {
    await tx.update(runValues).set({ vaultToken: null, textHash: null, bindHash: null, valid: false })
      .where(and(eq(runValues.runId, runId), eq(runValues.name, r.name)));
    await tx.delete(piiVault).where(eq(piiVault.token, r.token!));
  }
  return rows.map((r) => r.name);
}

/**
 * V-4: retry / "run again" types the SOURCE run's values: each given value of `fromRunId` is sealed again for
 * `toRunId` (source `copied`). Asked-but-empty names are copied empty. A password is never copied (J4: asked again, or
 * the profile's saved one). Returns the names copied.
 */
export async function copyRunValues(tx: Tx, c: { userId: string; fromRunId: string; toRunId: string }): Promise<string[]> {
  if (c.fromRunId === c.toRunId) return [];
  const rows = await tx.select({ name: runValues.name, label: runValues.label, token: runValues.vaultToken }).from(runValues)
    .where(eq(runValues.runId, c.fromRunId)).orderBy(asc(runValues.name));
  const out: string[] = [];
  for (const r of rows) {
    if (isSecretName(r.name)) continue;
    if (!r.token) {
      await addAskedRunValue(tx, { userId: c.userId, runId: c.toRunId, name: r.name, label: r.label });
      continue;
    }
    let value: string | null = await openVault(tx, r.token);
    if (value === null || value === "") continue;
    await putRunValue(tx, { userId: c.userId, runId: c.toRunId, name: r.name, value, source: "copied", label: r.label });
    value = null;
    out.push(r.name);
  }
  return out;
}

export type ValueScope = "run" | "profile" | "built_in";

/** One value name a run can use, with where it resolves. Never a value. */
export interface RunValueRow {
  name: string;
  label: string;
  source: RunValueSource | ProfileValueSource | "built_in";
  scope: ValueScope;
  filled: boolean;
  valid: boolean;
  updatedAt: Date;
}

/**
 * The value names a run can use, resolved as V-3 (defaults come from the recipe; the caller passes them where it has
 * one): the run's own rows, then each profile value as `session.<snake>` when the run has no given value of that
 * name, then the built-ins. Secrets are included (callers drop them where the AI could see them). Never a value.
 */
export async function runValueRows(tx: Tx, runId: string, o: { userId?: string; builtIns?: boolean } = {}): Promise<RunValueRow[]> {
  const userId = o.userId ?? (await runOf(tx, runId)).userId;
  const own = await tx.select({
    name: runValues.name, label: runValues.label, source: runValues.source, valid: runValues.valid, token: runValues.vaultToken, updatedAt: runValues.updatedAt,
  }).from(runValues).where(eq(runValues.runId, runId)).orderBy(asc(runValues.name));
  const out = new Map<string, RunValueRow>();
  for (const r of own) out.set(r.name, { name: r.name, label: r.label, source: r.source, scope: "run", filled: !!r.token, valid: r.valid, updatedAt: r.updatedAt });
  for (const p of await profileValueRows(tx, userId)) {
    const name = sessionNameOf(p.name);
    const mine = out.get(name);
    if (mine?.filled) continue; // V-3: the run's own value wins
    out.set(name, { name, label: mine?.label ?? p.label, source: p.source, scope: "profile", filled: true, valid: p.valid, updatedAt: p.updatedAt });
  }
  if (o.builtIns !== false) {
    for (const b of BUILT_IN_VALUES) out.set(b, { name: b, label: BUILT_IN_LABEL[b], source: "built_in", scope: "built_in", filled: true, valid: true, updatedAt: new Date() });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Names, labels, sources and checks of the values a run can use (the run's rows + profile fallbacks), by name. */
export async function runValueMeta(tx: Tx, runId: string | null): Promise<Map<string, RunValueRow>> {
  if (!runId) return new Map();
  return new Map((await runValueRows(tx, runId, { builtIns: false })).map((r) => [r.name, r]));
}

/**
 * THE decrypt-at-typing-time function for a run (FX1.3, V-3): the value `name` resolves to for this run, for the one
 * act (or clipboard copy, or login fill) that types it now. Order: the run's own value, the recipe default
 * (`defaults`), the profile value, else null (the caller asks). The caller sends it once and drops it.
 */
export async function readRunValueForTyping(
  tx: Tx, runId: string | null, name: string, o: { defaults?: ReadonlyMap<string, string> } = {},
): Promise<{ value: string; valid: boolean; scope: ValueScope | "default" } | null> {
  if (!runId || !isSessionValueName(name)) return null;
  if (isBuiltInValue(name)) return { value: builtInValue(name, runId), valid: true, scope: "built_in" };
  const [r] = await tx.select({ valid: runValues.valid, token: runValues.vaultToken }).from(runValues)
    .where(and(eq(runValues.runId, runId), eq(runValues.name, name))).limit(1);
  if (r?.token) {
    const value = await openVault(tx, r.token);
    if (value !== null && value !== "") return { value, valid: r.valid, scope: "run" };
  }
  const d = o.defaults?.get(name);
  if (d !== undefined && d.trim()) {
    const v = validatorOfName(name);
    return { value: d.trim(), valid: v ? FIELD_VALIDATORS[v].safeParse(d.trim()).success : true, scope: "default" };
  }
  const { userId } = await runOf(tx, runId);
  const [p] = await tx.select({ valid: profileValues.valid, token: profileValues.vaultToken }).from(profileValues)
    .where(and(eq(profileValues.userId, userId), eq(profileValues.name, profileNameOf(name)))).limit(1);
  if (!p) return null;
  const value = await openVault(tx, p.token);
  return value === null || value === "" ? null : { value, valid: p.valid, scope: "profile" };
}

/**
 * The profile value for `session.x` (or `profile.x`), decrypted for the one act that types it now (a connector send
 * made in plain chat, with no run). null when the user has none.
 */
export async function readProfileValueForTyping(tx: Tx, userId: string, name: string): Promise<{ value: string; valid: boolean } | null> {
  const [p] = await tx.select({ valid: profileValues.valid, token: profileValues.vaultToken }).from(profileValues)
    .where(and(eq(profileValues.userId, userId), eq(profileValues.name, profileNameOf(name)))).limit(1);
  if (!p) return null;
  const value = await openVault(tx, p.token);
  return value === null || value === "" ? null : { value, valid: p.valid };
}

/** textHash of every value the run can use (its own, the profile's, the built-ins): an echo never enters a static text set. */
/**
 * Feature #12 (R2): text and bind hashes (NEVER the value) of login values code typed into a page from a password manager in a
 * run. A manager's value is not a run value (nothing from it is stored), so these hashes make page text that echoes it
 * (a "Welcome, <user>" line) masked and treated as held, exactly like a vault value (runValueHashes / runValueTags).
 */
// shortcut: kept in this process's memory (bounded, oldest run dropped first): after a restart a page echo of the manager's user name is not masked until code types it again — upgrade: a hash-only column on runs written by the typing path
// Kept on globalThis: server.ts (tsx) and the Next bundle each load their own copy of this module (review 2 MED-5).
type PmHashes = { h: string; b: string; salt: string; userId: string };
const PM_TYPED = ((globalThis as { finorchPmTyped?: Map<string, PmHashes[]> }).finorchPmTyped ??= new Map<string, PmHashes[]>());
const PM_TYPED_RUNS = 5000;
/**
 * Code typed `value` from a password manager in `runId`: its text hash (exact) and its salted bind hash (masks it at
 * the start of a longer text too, "client_a (GSTIN …)", review 3 MED-A), like a vault value. Hashes only.
 */
export async function notePmValue(tx: Tx, runId: string, value: string): Promise<void> {
  if (!value.trim()) return;
  const { userId } = await runOf(tx, runId);
  const salt = (await profileSession(tx, userId)).bindSalt;
  const one = { h: textHash(value), b: bindHash(salt, value), salt, userId };
  let list = PM_TYPED.get(runId);
  if (!list) {
    if (PM_TYPED.size >= PM_TYPED_RUNS) PM_TYPED.delete(PM_TYPED.keys().next().value!);
    list = [];
    PM_TYPED.set(runId, list);
  }
  if (list.length < 10 && !list.some((x) => x.h === one.h)) list.push(one);
}
const pmTypedOf = (runId: string): PmHashes[] => PM_TYPED.get(runId) ?? [];

export async function runValueHashes(tx: Tx, runId: string | null): Promise<Set<string>> {
  if (!runId) return new Set();
  const { userId } = await runOf(tx, runId);
  const own = await tx.select({ h: runValues.textHash }).from(runValues).where(and(eq(runValues.runId, runId), isNotNull(runValues.textHash)));
  const prof = await tx.select({ h: profileValues.textHash }).from(profileValues).where(eq(profileValues.userId, userId));
  return new Set([...own.map((r) => r.h!), ...prof.map((r) => r.h), ...BUILT_IN_VALUES.map((b) => textHash(builtInValue(b, runId))), ...pmTypedOf(runId).map((x) => x.h)]);
}

/**
 * `{salt, binds}` for the extension's local bind match while a run records (CONTRACT.md "Bind hash"): the user's value
 * salt and one hash per given value the run can use (own first, then the profile's under their `session.` name).
 * Hashes only. No password hash leaves (M12 J4).
 */
export async function runBindHashes(tx: Tx, runId: string | null): Promise<{ salt: string; binds: { bind: string; hash: string }[] } | null> {
  if (!runId) return null;
  const { userId } = await runOf(tx, runId);
  const salt = (await profileSession(tx, userId)).bindSalt;
  const own = await tx.select({ bind: runValues.name, hash: runValues.bindHash }).from(runValues)
    .where(and(eq(runValues.runId, runId), isNotNull(runValues.bindHash)));
  const have = new Set(own.map((r) => r.bind));
  const prof = (await tx.select({ name: profileValues.name, hash: profileValues.bindHash }).from(profileValues).where(eq(profileValues.userId, userId)))
    .map((p) => ({ bind: sessionNameOf(p.name), hash: p.hash })).filter((p) => !have.has(p.bind));
  return { salt, binds: [...own.map((r) => ({ bind: r.bind, hash: r.hash! })), ...prof].filter((b) => !isSecretName(b.bind)) };
}

/**
 * `{salt, binds}` of the user's PROFILE values (as `session.` names) for a recording with no run (Teach): the user's
 * value salt and one hash per profile value. Hashes only; no password hash leaves (M12 J4).
 */
export async function profileBindHashes(tx: Tx, userId: string): Promise<{ salt: string; binds: { bind: string; hash: string }[] }> {
  const salt = (await profileSession(tx, userId)).bindSalt;
  const rows = await tx.select({ name: profileValues.name, hash: profileValues.bindHash }).from(profileValues).where(eq(profileValues.userId, userId));
  return { salt, binds: rows.map((p) => ({ bind: sessionNameOf(p.name), hash: p.hash })).filter((b) => !isSecretName(b.bind)) };
}

/** Bind-hash test "is this text a value the run can use?" (case and spaces do not count). Hashes only. */
export async function runValueCheck(tx: Tx, runId: string): Promise<(words: string) => boolean> {
  const got = await runBindHashes(tx, runId).catch(() => null);
  if (!got) return () => true; // fail closed (R2)
  const held = new Set([...got.binds.map((b) => b.hash), ...pmTypedOf(runId).map((x) => x.b)]); // #12: manager values too
  // Passwords are left out of the binds above; they are never context words either way.
  return (words) => held.has(bindHash(got.salt, words));
}

/** The tag a value of ANOTHER run (or an old session value) gets in a model's page table: masked, but not a name to type. */
export const EARLIER_VALUE_TAG = "a value of an earlier order";
/** #12: the tag of a value code typed from a password manager (masked; not a value name a step may bind to). */
export const PM_VALUE_TAG = "a value from your password manager";

/**
 * R2 backstop masks (D-143) for a run: textHash -> tag (exact) and bindHash -> tag with the user's value salt
 * (starts-with). This run's own values and the profile's carry their `session.` name; every other value the user's
 * runs or old sessions hold is masked too, as EARLIER_VALUE_TAG (it is not this run's to type, but the AI must never
 * see it). Hashes taken at write time only, no decrypt.
 */
export async function runValueTags(tx: Tx, runId: string): Promise<{ exact: Map<string, string>; prefix: { salt: string; hashes: Map<string, string> } }> {
  const { userId } = await runOf(tx, runId);
  const salt = (await profileSession(tx, userId)).bindSalt;
  const exact = new Map<string, string>();
  const hashes = new Map<string, string>();
  const put = (h: string | null, b: string | null, tag: string) => {
    if (h && !exact.has(h)) exact.set(h, tag);
    if (b && !hashes.has(b)) hashes.set(b, tag);
  };
  const own = await tx.select({ name: runValues.name, h: runValues.textHash, b: runValues.bindHash }).from(runValues)
    .where(and(eq(runValues.runId, runId), isNotNull(runValues.textHash)));
  for (const r of own) put(r.h, r.b, r.name);
  for (const x of pmTypedOf(runId)) put(x.h, x.b, PM_VALUE_TAG); // #12: a manager's value (exact and starts-with; no name to map a step to)
  for (const p of await tx.select({ name: profileValues.name, h: profileValues.textHash, b: profileValues.bindHash }).from(profileValues).where(eq(profileValues.userId, userId))) {
    put(p.h, p.b, sessionNameOf(p.name));
  }
  const others = await tx.select({ h: runValues.textHash, b: runValues.bindHash }).from(runValues)
    .where(and(eq(runValues.userId, userId), ne(runValues.runId, runId), isNotNull(runValues.textHash)));
  for (const r of others) put(r.h, r.b, EARLIER_VALUE_TAG);
  // CORE2-1b: values waiting in a chat for its next run are not this run's to type either.
  for (const r of await tx.select({ h: chatValues.textHash, b: chatValues.bindHash }).from(chatValues).where(eq(chatValues.userId, userId))) {
    put(r.h, r.b, EARLIER_VALUE_TAG);
  }
  const old = await tx.select({ h: sessionValues.textHash }).from(sessionValues).where(and(eq(sessionValues.userId, userId), ne(sessionValues.textHash, "asked")));
  for (const r of old) put(r.h, null, EARLIER_VALUE_TAG); // other salt: exact match only
  return { exact, prefix: { salt, hashes } };
}

/**
 * "Is this text a value the user holds anywhere?" (any run, the profile, any old session): bind hashes with each
 * salt, case and spaces do not count. For words that go to a model as context (brain, memory, follow-up guide).
 * `userId` narrows to one user; without it the caller's RLS view decides (withUser: the user's own rows).
 */
/** The transaction's RLS user (withUser sets app.user_id), or null. */
async function rlsUser(tx: Tx): Promise<string | null> {
  const r = await tx.execute(sql`select current_setting('app.user_id', true) as id`).catch(() => null);
  const rows = ((r as unknown as { rows?: { id?: string | null }[] } | null)?.rows ?? (r as unknown as { id?: string | null }[] | null)) ?? [];
  return rows[0]?.id || null;
}

export async function anyValueCheck(tx: Tx, userId?: string): Promise<(words: string) => boolean> {
  const bySalt = new Map<string, Set<string>>();
  const add = (salt: string, h: string | null) => { if (h) (bySalt.get(salt) ?? bySalt.set(salt, new Set()).get(salt)!).add(h); };
  const profileOf = (uid: typeof runValues.userId | typeof profileValues.userId | typeof chatValues.userId) =>
    and(eq(workSessions.userId, uid), eq(workSessions.kind, "profile"));
  const run = await tx.select({ salt: workSessions.bindSalt, h: runValues.bindHash }).from(runValues)
    .innerJoin(workSessions, profileOf(runValues.userId)).where(userId ? eq(runValues.userId, userId) : undefined);
  for (const r of run) add(r.salt, r.h);
  const prof = await tx.select({ salt: workSessions.bindSalt, h: profileValues.bindHash }).from(profileValues)
    .innerJoin(workSessions, profileOf(profileValues.userId)).where(userId ? eq(profileValues.userId, userId) : undefined);
  for (const r of prof) add(r.salt, r.h);
  const chat = await tx.select({ salt: workSessions.bindSalt, h: chatValues.bindHash }).from(chatValues)
    .innerJoin(workSessions, profileOf(chatValues.userId)).where(userId ? eq(chatValues.userId, userId) : undefined);
  for (const r of chat) add(r.salt, r.h);
  const old = await tx.select({ salt: workSessions.bindSalt, h: sessionValues.bindHash }).from(sessionValues)
    .innerJoin(workSessions, eq(workSessions.id, sessionValues.sessionId)).where(userId ? eq(sessionValues.userId, userId) : undefined);
  for (const r of old) add(r.salt, r.h);
  // #12 (review 4 MED-1): a value code typed from a password manager is held too (chat hints, memory rules refuse it).
  // Only this user's entries (review 5 LOW-A): with no `userId`, the transaction's RLS user (app.user_id); none = none.
  const me = userId ?? (await rlsUser(tx));
  if (me) for (const list of PM_TYPED.values()) for (const x of list) if (x.userId === me) add(x.salt, x.b);
  // fix5 M-1: each distinct text is hashed once per salt per check instance (a bounded memo; callers test many windows).
  const memo = new Map<string, boolean>();
  return (w) => {
    const hit = memo.get(w);
    if (hit !== undefined) return hit;
    const r = [...bySalt].some(([s, hs]) => hs.has(bindHash(s, w)));
    if (memo.size < 20000) memo.set(w, r);
    return r;
  };
}

// ── Profile values ─────────────────────────────────────────────────────────

/**
 * Stores one profile value (V-5: only the user writes one: settings, a profile card, "save for next time", a file or
 * an app the user links). `name` may be `profile.x` or `session.x`. Replaces the value of the same name in place.
 */
export async function putProfileValue(
  tx: Tx,
  v: { userId: string; name: string; value: string; source: ProfileValueSource; label?: string },
): Promise<{ name: string; valid: boolean }> {
  const name = profileNameOf(v.name);
  if (!isProfileValueName(name) || isBuiltInValue(sessionNameOf(name))) throw new SessionError("bad_name", "A profile value name must be profile.<snake_case>.");
  const { value, valid } = checked(name, v.value);
  const ps = await profileSession(tx, v.userId);
  const hashes = { textHash: textHash(value), bindHash: bindHash(ps.bindSalt, value) };
  const kp = keyProviderFromEnv();
  const label = v.label?.trim() ? v.label.trim().slice(0, LABEL_MAX) : undefined;
  const where = and(eq(profileValues.userId, v.userId), eq(profileValues.name, name));
  const [old] = await tx.select({ token: profileValues.vaultToken }).from(profileValues).where(where).limit(1);
  // Migration 0021 moved a profile value WITH its vault row: the old session_values row (history) still points at that
  // token. Such a token is not sealed again in place (the history row would change); the profile value gets a new one.
  const shared = old ? (await tx.select({ id: sessionValues.id }).from(sessionValues).where(eq(sessionValues.vaultToken, old.token)).limit(1)).length > 0 : false;
  if (old && !shared) {
    const sealed = await encrypt(kp, value, old.token);
    await vaultSetCiphertext(tx, old.token, sealed.ciphertext, sealed.dataKeyId);
    await tx.update(profileValues).set({ source: v.source, valid, ...hashes, ...(label ? { label } : {}) }).where(where);
  } else if (old) {
    const token = uuidv7();
    const sealed = await encrypt(kp, value, token);
    await tx.insert(piiVault).values({ userId: v.userId, sessionId: ps.id, token, piiType: name, ...sealed });
    await tx.update(profileValues).set({ vaultToken: token, source: v.source, valid, ...hashes, ...(label ? { label } : {}) }).where(where);
  } else {
    const token = uuidv7();
    const sealed = await encrypt(kp, value, token);
    await tx.insert(piiVault).values({ userId: v.userId, sessionId: ps.id, token, piiType: name, ...sealed });
    await tx.insert(profileValues).values({ userId: v.userId, name, label: label ?? labelOfName(sessionNameOf(name)), vaultToken: token, source: v.source, valid, ...hashes });
  }
  return { name, valid };
}

/** The user's profile values: names, labels, sources and checks. Never a value. */
export async function profileValueRows(tx: Tx, userId: string): Promise<{ name: string; label: string; source: ProfileValueSource; valid: boolean; updatedAt: Date }[]> {
  return tx.select({ name: profileValues.name, label: profileValues.label, source: profileValues.source, valid: profileValues.valid, updatedAt: profileValues.updatedAt })
    .from(profileValues).where(eq(profileValues.userId, userId)).orderBy(asc(profileValues.name));
}

/**
 * Removes one profile value and its vault row (the user's "forget" in settings). False when there was none. A value
 * migration 0021 moved shares its vault row with the old session_values row it came from: the user forgets the value,
 * so that history row goes too (else the vault row could not be deleted: session_values.vault_token is NOT NULL).
 */
export async function forgetProfileValue(tx: Tx, userId: string, name: string): Promise<boolean> {
  const where = and(eq(profileValues.userId, userId), eq(profileValues.name, profileNameOf(name)));
  const [r] = await tx.delete(profileValues).where(where).returning({ token: profileValues.vaultToken });
  if (!r) return false;
  await tx.delete(sessionValues).where(and(eq(sessionValues.userId, userId), eq(sessionValues.vaultToken, r.token)));
  await tx.delete(piiVault).where(eq(piiVault.token, r.token));
  return true;
}

// ── Chat values (CORE2-1b: task inputs given in a chat with no run open; they wait for the chat's next run) ──

/**
 * Stores one task input of a chat that has no run open (D-core2-1b2): the answer to the brain's ask, a value read from
 * a file attached in the order box. Encrypted under a new vault token in `sessionId` (the work session the chat uses),
 * hashed like a run value. Replaces the chat's waiting value of the same name. Never the profile (V-5).
 */
export async function putChatValue(
  tx: Tx,
  v: { userId: string; chatId: string; sessionId: string; name: string; value: string; source: ChatValueSource; label?: string },
): Promise<{ name: string; valid: boolean }> {
  if (!isSessionValueName(v.name) || isBuiltInValue(v.name) || isSecretName(v.name)) throw new SessionError("bad_name", "A value name must be session.<snake_case>.");
  const { value, valid } = checked(v.name, v.value);
  const salt = (await profileSession(tx, v.userId)).bindSalt;
  const token = uuidv7();
  const sealed = await encrypt(keyProviderFromEnv(), value, token);
  await tx.insert(piiVault).values({ userId: v.userId, sessionId: v.sessionId, token, piiType: v.name, ...sealed });
  const label = (v.label?.trim() || labelOfName(v.name)).slice(0, LABEL_MAX);
  const row = { vaultToken: token, source: v.source, valid, label, textHash: textHash(value), bindHash: bindHash(salt, value), sessionId: v.sessionId };
  const [old] = await tx.select({ token: chatValues.vaultToken }).from(chatValues)
    .where(and(eq(chatValues.chatId, v.chatId), eq(chatValues.name, v.name))).limit(1);
  if (old) {
    await tx.update(chatValues).set(row).where(and(eq(chatValues.chatId, v.chatId), eq(chatValues.name, v.name)));
    await tx.delete(piiVault).where(eq(piiVault.token, old.token));
  } else {
    await tx.insert(chatValues).values({ userId: v.userId, chatId: v.chatId, name: v.name, ...row });
  }
  return { name: v.name, valid };
}

/** The values waiting in a chat for its next run: names, labels, sources, checks and hashes. Never a value. */
export async function chatValueRows(tx: Tx, chatId: string): Promise<{ name: string; label: string; source: ChatValueSource; valid: boolean; textHash: string }[]> {
  return tx.select({ name: chatValues.name, label: chatValues.label, source: chatValues.source, valid: chatValues.valid, textHash: chatValues.textHash })
    .from(chatValues).where(eq(chatValues.chatId, chatId)).orderBy(asc(chatValues.name));
}

/**
 * The chat's next run takes the chat's waiting values (D-core2-1b2, one value step at the start): each is sealed again
 * under a new vault token in the run's work session (plaintext never leaves this function, as copyRunValues) and the
 * chat row and its vault row go. A value given in the chat is newer than one a retry copied, so it replaces it. A run
 * of another user or no chat: nothing. Returns the names moved.
 */
export async function takeChatValues(tx: Tx, t: { chatId: string; runId: string }): Promise<string[]> {
  const run = await runOf(tx, t.runId);
  const rows = await tx.select({ name: chatValues.name, label: chatValues.label, source: chatValues.source, token: chatValues.vaultToken })
    .from(chatValues).where(and(eq(chatValues.chatId, t.chatId), eq(chatValues.userId, run.userId))).orderBy(asc(chatValues.name));
  const out: string[] = [];
  for (const r of rows) {
    let value: string | null = await openVault(tx, r.token);
    if (value !== null && value !== "") {
      await putRunValue(tx, { userId: run.userId, runId: t.runId, name: r.name, value, source: r.source, label: r.label });
      out.push(r.name);
    }
    value = null;
    await tx.delete(chatValues).where(and(eq(chatValues.chatId, t.chatId), eq(chatValues.name, r.name)));
    await tx.delete(piiVault).where(eq(piiVault.token, r.token));
  }
  return out;
}

/** Shortcut 287: a value waits in a chat at most this long, whatever the user's retention is. */
export const CHAT_VALUE_MAX_DAYS = 30;

/**
 * Shortcut 287: expires the values waiting in chats (chat_values). A task input given with no run open must not wait
 * for ever: a row goes after CHAT_VALUE_MAX_DAYS, or after the user's `sessionRetentionDays` when that is shorter
 * (the chat's retention), counted from its last change, or when its work session is past `delete_after`. The vault row
 * goes with it, in the same transaction. Runs on the jobs pool (BYPASSRLS, A-16: the retention job). Returns how many
 * rows were deleted. Names and counts only.
 */
export async function expireChatValues(db: Db): Promise<number> {
  return db.transaction(async (tx) => {
    const due = await tx.execute<{ token: string }>(sql`
      delete from chat_values cv using work_sessions ws, users u
      where ws.id = cv.session_id and u.id = cv.user_id
        and (cv.updated_at < now() - make_interval(days => least(${CHAT_VALUE_MAX_DAYS},
               case when (u.settings->>'sessionRetentionDays') ~ '^[0-9]+$' and (u.settings->>'sessionRetentionDays')::int > 0
                    then (u.settings->>'sessionRetentionDays')::int else ${SESSION_RETENTION_DAYS} end))
             or ws.delete_after < now())
      returning cv.vault_token as token`);
    const tokens = due.rows.map((r) => r.token);
    if (tokens.length) await tx.delete(piiVault).where(inArray(piiVault.token, tokens));
    return tokens.length;
  });
}
