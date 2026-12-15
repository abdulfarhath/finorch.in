/**
 * Work sessions for the UI and the engine (FX4.5, F-05, DATA_MODEL §2): files of a session; value names; values
 * found in files; values the user gives on a `missing_data` card.
 * Server only. Every function takes the caller's RLS transaction (`withRequestUser`), so it sees only own rows.
 *
 * CORE2-1: values belong to a RUN (run_values) or to the user's profile (profile_values), never to the session.
 * PRIVACY (R2, R3): nothing here decrypts or returns a value. Values go in through `putRunValue` / `putProfileValue`
 * (encrypted); the one decrypt stays `readRunValueForTyping`. Audit rows carry ids, value names and counts only.
 */
import {
  addAskedRunValue, and, asc, chatValues, chats, clearRunValues, eq, getWorkSession, inArray, isBuiltInValue, profileValues, putChatValue,
  putProfileValue, putRunValue, runValueRows, runValues, runs, sessionFiles, sessionNameOf, type RunValueRow, type SessionValueSource, type Tx,
} from "@orchesh/db";
import { type FactFlags, FIELD_VALIDATORS, TASK_WORDS, isProfileFact, isSessionFileName, isSessionValueName, isSecretName, validatorOfName } from "@orchesh/shared";
import { textHash } from "@orchesh/snapshot";
import { auditAs } from "./audit";
import { declaredFactFlags } from "./value-facts";
import type { Found } from "./value-extract";

type User = { id: string };
const who = (u: User) => ({ userId: u.id, actor: "user" });

/** A plain-language reason shown to the user; never a value. */
export class SessionActionError extends Error {}

// ── Old session values (history: read by no new run, CORE2-1) ─────────────────

/**
 * The text_hash marker of an asked-but-empty OLD session value (session_values, before CORE2-1). A run value that is
 * asked has no vault token and no hashes instead (run_values), so new code never writes this marker.
 */
export const ASKED_HASH = "asked";

/**
 * Label suffix an OLD session value taken from an order carried (session_values had no source for it). CORE2-1: a run
 * value from its order has source `order`; the suffix is only stripped from labels still holding it.
 */
export const FROM_ORDER = " (from your order)";

/**
 * R3 (6 Dec 2026, replaces the L2 keep-list): words of a value name that mark free text for ONE task (a search term,
 * a chat contact, a message). A value name is task-only when one of these is a whole word of it (`session.search_query`,
 * `session.message_text`, `session.contact_name`, `session.send_to`). Everything else is kept: Orchesh serves CA firms,
 * and names, company names, dates of birth, account numbers, user names and designations must not be asked again
 * on every order. CORE2-1b: the list lives in @orchesh/shared (TASK_WORDS, also read by isProfileFactName).
 */
export const TASK_ONLY_WORDS = TASK_WORDS;
const TASK_ONLY = new Set<string>(TASK_ONLY_WORDS);
const isTaskOnly = (name: string) => name.replace(/^session\./, "").split("_").some((w) => TASK_ONLY.has(w));

/**
 * Names of values a new order must not reuse, that still hold a value:
 * - a value an earlier order gave (source ai_ask, label ends with FROM_ORDER);
 * - L2 / R3: task-only free text the user typed on the AI's ASK (source ai_ask, no validator for the name, a
 *   TASK_ONLY_WORDS word in the name), e.g. "chinnu" for session.search_query.
 * Every other ASK answer stays (session.name, session.company_name, session.date_of_birth, ...), as do values with a
 * validator (PAN, GSTIN, email, phone, IFSC, ...), source `you` and source `upload`.
 */
export function staleOrderNames(rows: { name: string; label: string; source: SessionValueSource; filled: boolean }[]): string[] {
  return rows.filter((r) => r.filled && r.source === "ai_ask"
    && (r.label.endsWith(FROM_ORDER) || (!validatorOfName(r.name) && isTaskOnly(r.name)))).map((r) => r.name);
}

/**
 * L2: source (and label) of a value the user types on a `missing_data` card. A value the AI asked for (row source
 * ai_ask) stays `ai_ask` (DATA_MODEL §3 "asked by the AI": stored with source ai_ask), so staleOrderNames can find it;
 * the order mark leaves its label (the user typed it, the order did not give it). Any other value is `you`.
 */
export function askAnswerSource(old: { source: SessionValueSource; label: string } | undefined): { source: SessionValueSource; label?: string } {
  if (old?.source !== "ai_ask") return { source: "you" };
  return old.label.endsWith(FROM_ORDER) ? { source: "ai_ask", label: old.label.slice(0, -FROM_ORDER.length) } : { source: "ai_ask" };
}

/**
 * CORE2-1 (V-8): `forgetOrderValues` is gone. A value an order gave belongs to that order's run (run_values), so
 * nothing has to be cleared before the next order: a new run starts with no values but its own. The word list above
 * (TASK_ONLY_WORDS / staleOrderNames) now only defines which old session values were NOT moved to the profile by
 * migration 0021 (the SQL holds the same words; order-leak.test.ts checks they match).
 *
 * M12 J4 (D-cc1): a password given "only for this run" is cleared when the run ends (task-end.ts): its vault row is
 * deleted and the name stays as an empty asked value of the run. A kept one is a profile value (saveMissingData).
 */
export async function forgetSecrets(tx: Tx, user: User, runId: string, names: string[]): Promise<string[]> {
  const gone = await clearRunValues(tx, runId, names.filter(isSecretName));
  if (gone.length) await auditAs(tx, { userId: user.id, actor: "system" }, "session.secret.forget", runId, gone.join(", "));
  return gone;
}

const FROM_FILE = / \(from (file\.[a-z][a-z0-9_]{0,59})\)$/;
/** Label of a value read from a file: "PAN (from file.pan_card)". */
const fromFileLabel = (label: string, file: string) => `${label} (from ${file})`;

/** CORE2-1: one value name a run can use (its own, a profile fallback or a built-in), with label and flags. Never a value. */
export interface RunValueInfo extends RunValueRow {
  /** The file a value was read from (`file.pan_card`), when its source is upload. */
  fromFile: string | null;
}

/** Value names a run can use (V-3: its own, then the profile's, then the built-ins) with label, source and flags. */
export async function runValueInfo(tx: Tx, runId: string): Promise<RunValueInfo[]> {
  return (await runValueRows(tx, runId)).map((r) => {
    const m = r.source === "upload" ? FROM_FILE.exec(r.label) : null;
    return { ...r, label: m ? r.label.slice(0, m.index) : r.label, fromFile: m?.[1] ?? null };
  });
}

/**
 * For the engine (explorer prompt, ASK handling): the value names a RUN can use, with label and filled flag (given
 * and valid). Never a value. Another run's values are never in it (V-2).
 */
export async function runValueNames(tx: Tx, runId: string): Promise<{ name: string; label: string; filled: boolean }[]> {
  return (await runValueInfo(tx, runId)).map((r) => ({ name: r.name, label: r.label, filled: r.filled && r.valid }));
}

/**
 * D-rev10 + CORE2-1: the value names that hold a valid value for the brain's facts: the open run's (its own, then the
 * profile's), or with no run the profile's (as `session.` names) and, CORE2-1b, the values waiting in this chat for its
 * next run. Names only.
 */
export async function filledValueNames(tx: Tx, userId: string, runId: string | null, chatId?: string | null): Promise<string[]> {
  if (runId) return (await runValueNames(tx, runId)).filter((v) => v.filled).map((v) => v.name);
  const rows = await tx.select({ name: profileValues.name, valid: profileValues.valid }).from(profileValues).where(eq(profileValues.userId, userId));
  const out = new Set(rows.filter((r) => r.valid).map((r) => sessionNameOf(r.name)));
  if (chatId) {
    for (const r of await tx.select({ name: chatValues.name, valid: chatValues.valid }).from(chatValues).where(eq(chatValues.chatId, chatId))) {
      if (r.valid) out.add(r.name);
    }
  }
  return [...out].sort();
}

/**
 * CORE2-1b (D-core2-1b2): where a value given with NO run open goes. A profile fact (PAN, GSTIN, name, address:
 * isProfileFact: the flag a saved skill declares, else the word list) goes to the user's profile; any other name is a task input and waits in the chat for its next
 * run (chat_values). With no chat it is refused: a task input always belongs to an order.
 */
export type NoRunScope = { kind: "profile" } | { kind: "chat"; chatId: string } | { kind: "refused" };
export const noRunScope = (name: string, chatId: string | null | undefined, declared?: FactFlags): NoRunScope =>
  isProfileFact(name, declared) ? { kind: "profile" } : chatId ? { kind: "chat", chatId } : { kind: "refused" };

/** A chat of the caller (RLS: own chats only), or a plain-words error. */
async function ownChat(tx: Tx, chatId: string): Promise<void> {
  const [c] = await tx.select({ id: chats.id }).from(chats).where(eq(chats.id, chatId)).limit(1);
  if (!c) throw new SessionActionError("This chat is not yours.");
}

/** A run of the caller in this session (RLS), or a plain-words error. */
export async function runOfSession(tx: Tx, runId: string, sessionId: string): Promise<void> {
  const [r] = await tx.select({ sessionId: runs.sessionId }).from(runs).where(eq(runs.id, runId)).limit(1);
  if (!r || r.sessionId !== sessionId) throw new SessionActionError("This run is not part of the session.");
}

/**
 * The value names a run can use (no password: the AI never sees one, J4) and the session's file names, for a model's
 * field map (recipe writer). Names only.
 */
export async function runNames(tx: Tx, runId: string, sessionId: string): Promise<{ values: string[]; files: string[] }> {
  const values = (await runValueRows(tx, runId, { builtIns: false })).map((r) => r.name).filter((n) => !isSecretName(n));
  return { values, files: (await sessionFileNames(tx, sessionId)).map((f) => f.name) };
}

/** For the engine (explorer prompt, UPLOAD checks): the session's file names, labelled with the user's file name. */
export async function sessionFileNames(tx: Tx, sessionId: string): Promise<{ name: string; label: string }[]> {
  const rows = await tx.select({ name: sessionFiles.name, fileName: sessionFiles.fileName }).from(sessionFiles)
    .where(eq(sessionFiles.sessionId, sessionId)).orderBy(asc(sessionFiles.name));
  return rows.map((r) => ({ name: r.name, label: r.fileName.slice(0, 80) }));
}

/**
 * Saves values found in a file (value-extract.ts) with source `upload`. CORE2-1b (D-core2-1b3): a file belongs to an
 * order when it was given for one: into the RUN the file was given for (its missing_data card, `runId`), else into the
 * CHAT's next run (attached in a chat with no run open, `chatId`: chat_values), and only a file given outside any
 * order goes to the user's profile, and then only profile facts (V-5, the user's own write). Client A's PAN from a file
 * of one order never fills client B's run. Never overwrites a value: a value already there (same text hash) is
 * skipped; a name in use gets a numeric suffix (`session.pan_2`); a name the run asked for and that is still empty is
 * filled. Returns the names saved.
 */
export async function saveExtractedValues(
  tx: Tx, user: User, s: { sessionId: string; runId?: string; chatId?: string; file: string; found: Found[] },
): Promise<string[]> {
  if (!s.found.length) return [];
  if (s.runId) await runOfSession(tx, s.runId, s.sessionId);
  else if (s.chatId) await ownChat(tx, s.chatId);
  const scope = s.runId ? "run" : s.chatId ? "chat" : "profile";
  const byName = new Map<string, string | null>();
  if (s.runId) {
    for (const r of await tx.select({ name: runValues.name, h: runValues.textHash }).from(runValues).where(eq(runValues.runId, s.runId))) byName.set(r.name, r.h);
  } else if (s.chatId) {
    for (const r of await tx.select({ name: chatValues.name, h: chatValues.textHash }).from(chatValues).where(eq(chatValues.chatId, s.chatId))) byName.set(r.name, r.h);
  } else {
    for (const r of await tx.select({ name: profileValues.name, h: profileValues.textHash }).from(profileValues).where(eq(profileValues.userId, user.id))) byName.set(sessionNameOf(r.name), r.h);
  }
  const saved: string[] = [];
  // Shortcut 288: only a file outside any order decides profile or not, and only then are the skills' flags read.
  const declared = !s.runId && !s.chatId ? await declaredFactFlags(tx, user.id) : undefined;
  for (const f of s.found) {
    const h = textHash(f.value);
    const family = [...byName.entries()].filter(([n]) => n === f.base || n.startsWith(`${f.base}_`) && /^\d+$/.test(n.slice(f.base.length + 1)));
    if (family.some(([, hh]) => hh === h)) continue; // already there
    let name: string | null = null;
    let label: string | undefined = fromFileLabel(f.label, s.file);
    if (byName.has(f.base) && byName.get(f.base) === null) { name = f.base; label = undefined; } // fill the asked one, keep its label
    else for (let k = 1; k <= 9 && !name; k++) { const n = k === 1 ? f.base : `${f.base}_${k}`; if (!byName.has(n)) name = n; }
    if (!name || !isSessionValueName(name) || isBuiltInValue(name)) continue;
    if (s.runId) await putRunValue(tx, { userId: user.id, runId: s.runId, name, value: f.value, source: "upload", label });
    else if (s.chatId) await putChatValue(tx, { userId: user.id, chatId: s.chatId, sessionId: s.sessionId, name, value: f.value, source: "upload", label });
    else if (isProfileFact(name, declared)) await putProfileValue(tx, { userId: user.id, name, value: f.value, source: "upload", label });
    else continue;
    byName.set(name, h);
    saved.push(name);
  }
  if (saved.length) await auditAs(tx, { userId: user.id, actor: "system" }, "session.value.extract", s.runId ?? s.sessionId, `${s.file} · ${scope} · ${saved.join(" ")}`.slice(0, 500));
  return saved;
}

// ── Profile values (V-5: only the user writes them) ───────────────────────────

/**
 * CORE2-1 (SPEC-5 §5.1 V-5): the user's own write of profile values (`session.pan` or `profile.pan` -> `profile.pan`):
 * settings, a profile card, "save for next time". Each value is checked by its name's validator first. No run ever
 * calls this with its values. A password is refused here (J4: only the login card's "save for next time" keeps one).
 * Returns the names saved and plain reasons for the rest; never a value.
 */
export async function saveProfileValues(
  tx: Tx, user: User, values: Readonly<Record<string, { value: string; label?: string }>>,
): Promise<MissingDataResult> {
  const filled: string[] = [];
  const errors: MissingDataResult["errors"] = [];
  for (const [key, v] of Object.entries(values).slice(0, 60)) {
    const name = sessionNameOf(key);
    if (!isSessionValueName(name) || isBuiltInValue(name) || isSecretName(name)) { errors.push({ key, error: "Unknown value name." }); continue; }
    const c = checkValue(name, v.value);
    if ("error" in c) { errors.push({ key, error: c.error }); continue; }
    await putProfileValue(tx, { userId: user.id, name, value: c.value, source: "you", ...(v.label ? { label: v.label } : {}) });
    filled.push(name);
  }
  if (filled.length) await auditAs(tx, who(user), "profile.value.save", user.id, filled.join(" ").slice(0, 500));
  return { filled, errors };
}

// ── Values the AI asks for (missing_data) ───────────────────────────────────

/**
 * For the engine: adds an empty named value the AI asked for (ASK op) to the RUN, so the next missing_data card and
 * the field review show it. Does nothing when the run has the name. Never takes a value.
 */
export async function addAskedValue(tx: Tx, user: User, s: { runId: string; name: string; label?: string }): Promise<{ name: string; created: boolean }> {
  if (!isSessionValueName(s.name)) throw new SessionActionError("A value name must be session.<snake_case>.");
  const r = await addAskedRunValue(tx, { userId: user.id, runId: s.runId, name: s.name, label: s.label });
  if (r.created) await auditAs(tx, { userId: user.id, actor: "ai" }, "session.value.ask", s.runId, s.name);
  return r;
}

const UPPER = new Set(["pan", "gstin", "ifsc", "tan", "cin"]);
const VALUE_MAX = 500;
/** Plain words for the refusal message; the rest read as their upper-case code (PAN, GSTIN). */
const VALIDATOR_WORD: Partial<Record<string, string>> = { pin: "PIN code", date: "date", aadhaar: "Aadhaar number" };

/** Server check of one value by its name's validator. Free text (no validator) is allowed (CARRY_OVER §3). */
export function checkValue(name: string, raw: string): { value: string } | { error: string } {
  const v = validatorOfName(name);
  let value = raw.trim();
  if (!value) return { error: "Enter a value." };
  if (value.length > VALUE_MAX) return { error: "The value is too long." };
  if (v && UPPER.has(v)) value = value.toUpperCase().replace(/\s+/g, "");
  if (v === "pin" || v === "mobile" || v === "din" || v === "aadhaar") value = value.replace(/[\s-]/g, "");
  if (v && !FIELD_VALIDATORS[v].safeParse(value).success) return { error: `This is not a valid ${VALIDATOR_WORD[v] ?? v.toUpperCase()}.` };
  return { value };
}

/**
 * D-order7 (amends D-rev10): values the order itself named by their field ("email test.user@example.com"), for THIS
 * order's run only. With a run open: that run's values. With none: they wait in the chat (`chatId`) and move into the
 * run this order starts (scopeRunValues). Never the profile, never `keep`, never a secret name (a password / OTP is
 * never typed in chat). Each value is checked (`checkValue`) as on the card. Names only in the audit row.
 */
export async function saveOrderValues(
  tx: Tx,
  user: User,
  s: { sessionId: string; runId?: string; chatId?: string; values: { key: string; value: string }[] },
): Promise<MissingDataResult> {
  await getWorkSession(tx, s.sessionId);
  if (s.runId) await runOfSession(tx, s.runId, s.sessionId);
  else if (s.chatId) await ownChat(tx, s.chatId);
  const filled: string[] = [];
  const errors: MissingDataResult["errors"] = [];
  for (const { key, value } of s.values) {
    if (!isSessionValueName(key) || isBuiltInValue(key) || isSecretName(key)) { errors.push({ key, error: "Unknown value name." }); continue; }
    if (!s.runId && !s.chatId) { errors.push({ key, error: "Give this with an order: it belongs to a task." }); continue; }
    const c = checkValue(key, value);
    if ("error" in c) { errors.push({ key, error: c.error }); continue; }
    if (s.runId) await putRunValue(tx, { userId: user.id, runId: s.runId, name: key, value: c.value, source: "you" });
    else await putChatValue(tx, { userId: user.id, chatId: s.chatId!, sessionId: s.sessionId, name: key, value: c.value, source: "you" });
    filled.push(key);
  }
  if (filled.length) {
    await auditAs(tx, who(user), "session.value.save", s.sessionId, `order (this run only) · ${s.runId ? `run ${s.runId}` : "chat"} · ${filled.join(" ")}`.slice(0, 500));
  }
  return { filled, errors };
}

export interface MissingDataResult {
  /** Keys (value and file names) that now have a value or file in the session. */
  filled: string[];
  /** Keys that were not saved, with a plain reason. */
  errors: { key: string; error: string }[];
}

/**
 * The `missing_data` card's values (FX4.5 e), each checked again here and saved encrypted. CORE2-1: with a run (the
 * card asks for that run) a value is a RUN value: source `you`, or `ai_ask` when the run asked for it (askAnswerSource,
 * L2). CORE2-1b (D-core2-1b2): with no run (the brain's ask, a value typed in plain chat with no run open) a profile
 * fact goes to the profile (V-5: the user's own write) and a task input waits in the chat (`chatId`) for its next run;
 * a task input with no chat is refused (noRunScope). `keep` ("save for next time") also saves each value to the
 * profile (the user's explicit choice). File keys are checked against the session's files (the page uploads them
 * first through POST /api/sessions/:id/files). A runId must be a run of this session; a chatId a chat of the user.
 */
export async function saveMissingData(
  tx: Tx,
  user: User,
  s: { sessionId: string; runId?: string; chatId?: string; values: { key: string; value: string }[]; fileKeys: string[]; keep?: boolean },
): Promise<MissingDataResult> {
  await getWorkSession(tx, s.sessionId);
  if (s.runId) await runOfSession(tx, s.runId, s.sessionId);
  else if (s.chatId) await ownChat(tx, s.chatId);
  const where: string[] = [];
  let declared: FactFlags | undefined; // read once, only when a value is given with no run open
  const filled: string[] = [];
  const errors: MissingDataResult["errors"] = [];
  for (const { key, value } of s.values) {
    if (!isSessionValueName(key) || isBuiltInValue(key)) { errors.push({ key, error: "Unknown value name." }); continue; }
    const c = checkValue(key, value);
    if ("error" in c) { errors.push({ key, error: c.error }); continue; }
    if (s.runId) {
      const [old] = await tx.select({ source: runValues.source, label: runValues.label }).from(runValues)
        .where(and(eq(runValues.runId, s.runId), eq(runValues.name, key))).limit(1);
      const src = askAnswerSource(old && old.source === "ai_ask" ? { source: "ai_ask", label: old.label } : undefined);
      await putRunValue(tx, { userId: user.id, runId: s.runId, name: key, value: c.value, source: src.source === "ai_ask" ? "ai_ask" : "you", ...(src.label ? { label: src.label } : {}) });
      if (s.keep) await putProfileValue(tx, { userId: user.id, name: key, value: c.value, source: "you" });
    } else {
      declared ??= await declaredFactFlags(tx, user.id);
      const scope = noRunScope(key, s.chatId, declared);
      if (scope.kind === "refused" || (scope.kind === "chat" && isSecretName(key))) {
        errors.push({ key, error: "Give this with an order: it belongs to a task." });
        continue;
      }
      if (scope.kind === "chat") await putChatValue(tx, { userId: user.id, chatId: scope.chatId, sessionId: s.sessionId, name: key, value: c.value, source: "you" });
      else await putProfileValue(tx, { userId: user.id, name: key, value: c.value, source: "you" });
      where.push(`${scope.kind} ${key}`);
    }
    filled.push(key);
  }
  const keys = s.fileKeys.filter(isSessionFileName);
  for (const k of s.fileKeys) if (!isSessionFileName(k)) errors.push({ key: k, error: "Unknown file name." });
  if (keys.length) {
    const have = new Set((await tx.select({ n: sessionFiles.name }).from(sessionFiles)
      .where(and(eq(sessionFiles.sessionId, s.sessionId), inArray(sessionFiles.name, keys)))).map((r) => r.n));
    for (const k of keys) {
      if (have.has(k)) filled.push(k);
      else errors.push({ key: k, error: "The file was not attached." });
    }
  }
  if (filled.length) {
    await auditAs(tx, who(user), "session.value.save", s.sessionId, `${s.runId ? `run ${s.runId} · ${s.keep ? "kept · " : ""}${filled.join(" ")}` : where.join(" ")}`.slice(0, 500));
  }
  return { filled, errors };
}
