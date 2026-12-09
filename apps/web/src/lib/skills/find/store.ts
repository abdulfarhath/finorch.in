/**
 * FIND layer 1: the user's own past orders, stored as templates (order_phrasings, RLS on user_id). A phrasing is written when an
 * order runs a skill (a known-card run, a route_skill match, an extend) and when the user picks a skill in the ask card. CODE
 * verifies that no order value remains in the template (template.ts), against every value the run holds (decrypted for
 * this check only) and against the hash check of every value the user holds anywhere. A template that fails is never stored.
 */
import {
  and, anyValueCheck, desc, eq, isBuiltInValue, isNull, orderPhrasings, readRunValueForTyping, runValueRows, sql, subagents, type Tx,
} from "@orchesh/db";
import { isSecretName } from "@orchesh/shared";
import { buildTemplate, type OrderValue } from "./template";
import type { Phrasing } from "./score";
import { words } from "./text";

/** Phrasings read at most (the newest used first). */
const MAX_PHRASINGS = 500;

export type PhrasingNote = { stored: true; template: string } | { stored: false; why: "empty" | "unresolved" | "value-left" | "no-literal" };

/** The user's phrasings of skills that are not merged away. RLS: the caller's own. */
export async function loadPhrasings(tx: Tx): Promise<(Phrasing & { id: string; uses: number })[]> {
  const rows = await tx.select({ id: orderPhrasings.id, subagentId: orderPhrasings.subagentId, template: orderPhrasings.template, fit: orderPhrasings.fit, uses: orderPhrasings.uses })
    .from(orderPhrasings).innerJoin(subagents, eq(subagents.id, orderPhrasings.subagentId))
    .where(isNull(subagents.mergedInto)).orderBy(desc(orderPhrasings.lastUsedAt)).limit(MAX_PHRASINGS);
  return rows;
}

/**
 * Writes the template of `order` for `subagentId`. `quotes`: the order's own words for each value the run took from it
 * (fillFromOrder's quote). `items`: the value names the skill's steps use; any with no value in the run (it will be asked) means
 * the order may still hold it: nothing is stored. A template that holds a value is refused (never stored).
 */
export async function notePhrasing(
  tx: Tx,
  o: { userId: string; subagentId: string; runId: string; order: string; quotes: readonly OrderValue[]; items: readonly { name: string }[]; fit?: "same" | "extends" },
): Promise<PhrasingNote> {
  const order = o.order.replace(/\s+/g, " ").trim().slice(0, 500);
  if (!words(order).length) return { stored: false, why: "empty" };
  const rows = await runValueRows(tx, o.runId, { userId: o.userId, builtIns: false });
  const have = new Map(rows.map((r) => [r.name, r]));
  for (const it of o.items) {
    if (isSecretName(it.name) || isBuiltInValue(it.name)) continue;
    const r = have.get(it.name);
    if (!r?.filled || !r.valid) return { stored: false, why: "unresolved" };
  }
  // Every value the run holds, as text, for the check only (never stored, never logged).
  const held: string[] = [];
  for (const r of rows) {
    if (!r.filled || isSecretName(r.name)) continue;
    const v = await readRunValueForTyping(tx, o.runId, r.name);
    if (v?.value) held.push(v.value);
  }
  // shortcut: a value the order holds that the skill has no slot for (and the user holds nowhere) stays as plain words — upgrade: model-marked values, masked output only
  const template = buildTemplate(order, o.quotes, held);
  if (!template) return { stored: false, why: "value-left" };
  // Backstop: no word, and no two next words, of the literal text equals a value the user holds anywhere (hash check).
  const is = await anyValueCheck(tx, o.userId);
  const lit = template.split(" ").filter((t) => !t.startsWith("{"));
  for (let i = 0; i < lit.length; i++) if (is(lit[i]!) || (i + 1 < lit.length && is(`${lit[i]} ${lit[i + 1]}`))) return { stored: false, why: "value-left" };
  const fit = o.fit ?? "same";
  await tx.insert(orderPhrasings).values({ userId: o.userId, subagentId: o.subagentId, template, fit }).onConflictDoUpdate({
    target: [orderPhrasings.userId, orderPhrasings.template],
    set: {
      // The same skill again: one more use. Another skill (the user picked a different one): the pick replaces it.
      uses: sql`case when ${orderPhrasings.subagentId} = ${o.subagentId} then ${orderPhrasings.uses} + 1 else 1 end`,
      subagentId: o.subagentId, fit, lastUsedAt: new Date(), updatedAt: new Date(),
    },
  });
  return { stored: true, template };
}

/** A phrasing the user used again from the page of the template (a test helper for reads). */
export async function phrasingsOf(tx: Tx, subagentId: string): Promise<string[]> {
  return (await tx.select({ t: orderPhrasings.template }).from(orderPhrasings).where(and(eq(orderPhrasings.subagentId, subagentId)))).map((r) => r.t);
}
