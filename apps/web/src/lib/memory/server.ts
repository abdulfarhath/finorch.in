/**
 * M5 memory, DB side for the web app (FIX_DECISIONS_TAKEN D-mem1). Every function runs in the caller's
 * `withRequestUser` / `withUser` tx (RLS: the caller's own rows). Session values are checked by bind hash only (never
 * decrypted, never selected); rule texts are never logged and the audit rows hold ids and the scope only (D6).
 */
import { and, bindHash, desc, eq, messages, saveMemory, sessionValues, workSessions, type Tx } from "@orchesh/db";
import type { MemoryScope, MemorySource, MemoryStatus } from "@orchesh/shared";
import { auditAs } from "../audit";
import { memoryRefused, type IsValue } from "./memory";

/**
 * Is a text one of the caller's stored session values (any of the caller's sessions)? Bind hashes with each session's
 * salt, like hintTraining: case and spaces do not count. Hashes only.
 */
export async function valueCheck(tx: Tx): Promise<IsValue> {
  const rows = await tx.select({ salt: workSessions.bindSalt, h: sessionValues.bindHash }).from(sessionValues)
    .innerJoin(workSessions, eq(workSessions.id, sessionValues.sessionId));
  const bySalt = new Map<string, Set<string>>();
  for (const r of rows) (bySalt.get(r.salt) ?? bySalt.set(r.salt, new Set()).get(r.salt)!).add(r.h);
  return (w) => [...bySalt].some(([salt, hs]) => hs.has(bindHash(salt, w)));
}

export type KeptRule = { id: string } | { refused: true };

/**
 * D3 + D6: keeps one rule unless it looks like PII, a secret or a session value (then nothing is stored). Audits
 * `memory.save` with the id and the scope only.
 */
export async function keepRule(
  tx: Tx, user: { id: string },
  r: { text: string; scope: MemoryScope; scopeKey: string | null; status: MemoryStatus; source: MemorySource },
  /** The whole message the rule came from: checked too (the rule is cut at 300 chars). */
  words?: string,
): Promise<KeptRule> {
  const isValue = await valueCheck(tx);
  if (memoryRefused(r.text, isValue) || (words !== undefined && memoryRefused(words, isValue))) return { refused: true };
  const saved = await saveMemory(tx, { userId: user.id, ...r });
  await auditAs(tx, { userId: user.id, actor: "user" }, "memory.save", saved.id, `${r.scope} · ${r.status}${saved.dropped.length ? ` · dropped ${saved.dropped.join(",")}` : ""}`);
  return { id: saved.id };
}

/** C2: texts of the chat's last user text messages, newest first (the caller filters them: lib/memory recentUserLines). */
export async function userTextsOf(tx: Tx, chatId: string, limit = 12): Promise<string[]> {
  const rows = await tx.select({ card: messages.card }).from(messages)
    .where(and(eq(messages.chatId, chatId), eq(messages.role, "user"))).orderBy(desc(messages.createdAt)).limit(limit);
  return rows.flatMap((r) => {
    const c = r.card as { t?: unknown; data?: { markdown?: unknown } };
    return c.t === "text" && typeof c.data?.markdown === "string" ? [c.data.markdown] : [];
  });
}
