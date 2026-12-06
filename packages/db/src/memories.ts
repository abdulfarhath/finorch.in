/**
 * M5 D3: rules the user taught (`memories`). Call inside `withUser` (the web app: `withRequestUser`), so RLS
 * (owner_only) shows and changes only the caller's rows. The caller refuses a text that looks like PII, a secret or a
 * session value BEFORE it gets here (apps/web/src/lib/memory); nothing here logs or audits the text.
 * Pattern from VCFO ask memory (scoped short sentences, per-scope caps, oldest dropped) without vectors or a service.
 */
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { MemoryScope, MemorySource, MemoryStatus } from "@orchesh/shared";
import type { Tx } from "./client.ts";
import { memories } from "./schema.ts";

/** Rules kept per scope (and per site / subagent): the oldest go when a new one is saved. */
export const MEMORY_CAPS: Record<MemoryScope, number> = { me: 15, site: 20, subagent: 20 };
/** Characters per rule (the migration checks it too). */
export const MEMORY_TEXT_MAX = 300;

export type MemoryInput = {
  userId: string; scope: MemoryScope; scopeKey: string | null; text: string; status: MemoryStatus; source: MemorySource;
};

export type MemoryRow = { id: string; scope: MemoryScope; scopeKey: string | null; text: string; status: MemoryStatus; createdAt: Date };

/** Ids past the cap, oldest last in `newestFirst`: the ones to drop. */
export function overCap(newestFirst: readonly { id: string }[], cap: number): string[] {
  return newestFirst.slice(cap).map((r) => r.id);
}

const sameScope = (scope: MemoryScope, key: string | null) =>
  and(eq(memories.scope, scope), key === null ? isNull(memories.scopeKey) : eq(memories.scopeKey, key));

/**
 * Saves one rule. The same text in the same scope is one row (saving it again approves it if it was proposed and
 * keeps its id). Then the scope's cap: the oldest rows past MEMORY_CAPS go. Returns the row id and the ids dropped.
 */
export async function saveMemory(tx: Tx, m: MemoryInput): Promise<{ id: string; dropped: string[] }> {
  const key = m.scope === "me" ? null : m.scopeKey;
  if (m.scope !== "me" && !key) throw new Error("memory scope key missing");
  const text = m.text.replace(/\s+/g, " ").trim().slice(0, MEMORY_TEXT_MAX);
  const [same] = await tx.select({ id: memories.id, status: memories.status }).from(memories)
    .where(and(sameScope(m.scope, key), eq(memories.text, text))).limit(1);
  let id: string;
  if (same) {
    id = same.id;
    if (same.status !== m.status && m.status === "approved") {
      await tx.update(memories).set({ status: "approved", updatedAt: sql`now()` }).where(eq(memories.id, id));
    }
  } else {
    const [row] = await tx.insert(memories).values({ userId: m.userId, scope: m.scope, scopeKey: key, text, status: m.status, source: m.source })
      .returning({ id: memories.id });
    id = row!.id;
  }
  const all = await tx.select({ id: memories.id }).from(memories).where(sameScope(m.scope, key)).orderBy(desc(memories.createdAt), desc(memories.id));
  const dropped = overCap(all, MEMORY_CAPS[m.scope]);
  if (dropped.length) await tx.delete(memories).where(inArray(memories.id, dropped));
  return { id, dropped };
}

/** [keep this]: a proposed rule becomes approved. Its scope, or null (not found / not the caller's). */
export async function approveMemory(tx: Tx, id: string): Promise<{ scope: MemoryScope } | null> {
  const [r] = await tx.update(memories).set({ status: "approved", updatedAt: sql`now()` }).where(eq(memories.id, id))
    .returning({ scope: memories.scope });
  return r ?? null;
}

/** [forget] / the Settings delete: removes one rule. Its scope, or null (not found / not the caller's). */
export async function forgetMemory(tx: Tx, id: string): Promise<{ scope: MemoryScope } | null> {
  const [r] = await tx.delete(memories).where(eq(memories.id, id)).returning({ scope: memories.scope });
  return r ?? null;
}

/** Settings "forget all": removes every rule of the caller (RLS). Returns how many went. */
export async function forgetAllMemories(tx: Tx): Promise<number> {
  return (await tx.delete(memories).returning({ id: memories.id })).length;
}

/** Every rule of the caller, for the Settings list: scope, then newest first. */
export async function listMemories(tx: Tx): Promise<MemoryRow[]> {
  return tx.select({ id: memories.id, scope: memories.scope, scopeKey: memories.scopeKey, text: memories.text, status: memories.status, createdAt: memories.createdAt })
    .from(memories).orderBy(asc(memories.scope), desc(memories.createdAt));
}

/** Approved rules for one run: `me`, the run's site (host) and its subagent when given. Oldest first (stable prompt). */
export async function rulesFor(tx: Tx, o: { site?: string | null; subagentId?: string | null }): Promise<MemoryRow[]> {
  const scopes = [sameScope("me", null)];
  if (o.site) scopes.push(sameScope("site", o.site));
  if (o.subagentId) scopes.push(sameScope("subagent", o.subagentId));
  return tx.select({ id: memories.id, scope: memories.scope, scopeKey: memories.scopeKey, text: memories.text, status: memories.status, createdAt: memories.createdAt })
    .from(memories).where(and(eq(memories.status, "approved"), or(...scopes))).orderBy(asc(memories.createdAt));
}
