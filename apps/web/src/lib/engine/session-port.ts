/**
 * The engine's ONE door to session data (values and files of a work session). Names, labels and "filled" flags only;
 * the single decrypt stays `readValueForTyping` (FX1.3), called at typing time by the training loop.
 *
 * shortcut: switch to lib/sessions.ts after merge — these bodies copy `sessionValueNames` / `addAskedValue` of the
 * sessions branch (worktree-agent-ae2170d0fc2ea2dd7) on top of packages/db work-sessions.ts with the same behaviour
 * (an asked, still empty value is a row with an encrypted "" and text_hash "asked").
 * upgrade: import { sessionValueNames, addAskedValue } from "../sessions" and delete the copies here.
 */
import {
  and, audit, bindHash, eq, getWorkSession, piiVault, readValueForTyping, sessionFiles, sessionValues, touchWorkSession, uuidv7,
  type Tx,
} from "@orchesh/db";
import { isSessionValueName, labelOfName } from "@orchesh/shared";
import { encrypt, keyProviderFromEnv } from "@orchesh/vault";

/** Same marker as lib/sessions.ts ASKED_HASH: an asked value without a value yet. */
export const ASKED_HASH = "asked";

/** For the explorer prompt: the session's value names, labels and filled flags. Never a value. */
export async function sessionValueNames(tx: Tx, sessionId: string): Promise<{ name: string; label: string; filled: boolean }[]> {
  const rows = await tx.select({ name: sessionValues.name, label: sessionValues.label, valid: sessionValues.valid, h: sessionValues.textHash })
    .from(sessionValues).where(eq(sessionValues.sessionId, sessionId)).orderBy(sessionValues.name);
  return rows.map((r) => ({ name: r.name, label: r.label, filled: r.h !== ASKED_HASH && r.valid }));
}

/** For the explorer prompt and UPLOAD checks: the session's file names and their file names on disk (labels). */
export async function sessionFileNames(tx: Tx, sessionId: string): Promise<{ name: string; label: string }[]> {
  const rows = await tx.select({ name: sessionFiles.name, fileName: sessionFiles.fileName }).from(sessionFiles)
    .where(eq(sessionFiles.sessionId, sessionId)).orderBy(sessionFiles.name);
  return rows.map((r) => ({ name: r.name, label: r.fileName.slice(0, 80) }));
}

/** ASK op: adds an empty named value the AI asked for. Does nothing when the name exists. Never takes a value. */
export async function addAskedValue(tx: Tx, user: { id: string }, s: { sessionId: string; name: string; label?: string }): Promise<{ name: string; created: boolean }> {
  if (!isSessionValueName(s.name)) throw new Error("A value name must be session.<snake_case>.");
  const ws = await getWorkSession(tx, s.sessionId);
  const [old] = await tx.select({ id: sessionValues.id }).from(sessionValues)
    .where(and(eq(sessionValues.sessionId, s.sessionId), eq(sessionValues.name, s.name))).limit(1);
  if (old) return { name: s.name, created: false };
  const token = uuidv7();
  const sealed = await encrypt(keyProviderFromEnv(), "", token);
  await tx.insert(piiVault).values({ userId: user.id, sessionId: s.sessionId, token, piiType: s.name, ...sealed });
  await tx.insert(sessionValues).values({
    userId: user.id, sessionId: s.sessionId, name: s.name, label: (s.label?.trim() || labelOfName(s.name)).slice(0, 120),
    vaultToken: token, source: "ai_ask", valid: false, textHash: ASKED_HASH,
    bindHash: `${ASKED_HASH}:${bindHash(ws.bindSalt, token)}`, // matches no typed value
  });
  await touchWorkSession(tx, s.sessionId);
  await audit(tx, { userId: user.id, actor: "ai", action: "session.value.ask", target: s.sessionId, detail: s.name });
  return { name: s.name, created: true };
}

/**
 * The value to type for `name`, or null when there is none yet. An asked-but-empty value reads as "" / invalid:
 * that is missing too. PRIVACY: the caller puts it in one `do` frame and drops it; never logged or stored.
 */
export async function valueToType(tx: Tx, sessionId: string, name: string): Promise<string | null> {
  const v = await readValueForTyping(tx, sessionId, name).catch(() => null);
  if (!v || !v.valid || v.value === "" || v.value.length > 4096) return null;
  return v.value;
}
