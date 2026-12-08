/**
 * L1 (8 Dec 2026): skills that read close to an order, with their vectors stored next to the skill version
 * (`skill_vectors`, RLS on user_id). The vector is made by code inside our server (similar-core.ts: word and trigram
 * overlap, no word lists; hashed vector, cosine in JS: a user has a few dozen skills at most). Labels only go in (R2/R3).
 *
 * One use: `likelyFor` before route_skill marks the skills whose text is near the order in the list the model reads.
 * It is a HINT. The model still picks from the full list and confirms the fit; code never picks by this score.
 * (An update path "same meaning -> next version" was removed: lane/fixg owns it, with server checks.)
 */
import { createHash } from "node:crypto";
import { and, eq, inArray, skillVectors, type Tx } from "@orchesh/db";
import { embed, LIKELY, METHOD, rank, skillDoc } from "./similar-core";

export { skillDoc, LIKELY };

/** What the matcher needs of a saved skill: ids, name, sites and the recipe's steps (labels). */
export interface SkillText { id: string; skillId: string; name: string; sites: readonly string[]; doc: string }

/** The skills of route-skill's list that carry a vector text (all of them, once the list is built by savedSkillList). */
export const textsOf = (list: readonly { id: string; skillId?: string | undefined; name: string; sites: string[]; doc?: string | undefined }[]): SkillText[] =>
  list.flatMap((s) => (s.skillId && s.doc ? [{ id: s.id, skillId: s.skillId, name: s.name, sites: s.sites, doc: s.doc }] : []));

const hashOf = (doc: string) => createHash("sha256").update(METHOD).update(doc).digest("hex").slice(0, 32);

/** The stored vectors of these skills; a missing or stale one is made and stored now. */
export async function vectorsFor(tx: Tx, userId: string, list: readonly SkillText[]): Promise<{ id: string; vec: number[] }[]> {
  if (!list.length) return [];
  const rows = await tx.select({ skillId: skillVectors.skillId, docHash: skillVectors.docHash, vec: skillVectors.vec })
    .from(skillVectors).where(inArray(skillVectors.skillId, list.map((s) => s.skillId)));
  const have = new Map(rows.map((r) => [r.skillId, r]));
  const out: { id: string; vec: number[] }[] = [];
  for (const s of list) {
    const h = hashOf(s.doc);
    const row = have.get(s.skillId);
    if (row && row.docHash === h && row.vec.length > 0) { out.push({ id: s.id, vec: row.vec }); continue; }
    const vec = embed(s.doc);
    await tx.insert(skillVectors).values({ userId, skillId: s.skillId, subagentId: s.id, method: METHOD, docHash: h, vec })
      .onConflictDoUpdate({ target: skillVectors.skillId, set: { method: METHOD, docHash: h, vec, subagentId: s.id } });
    out.push({ id: s.id, vec });
  }
  return out;
}

/** (a) Subagent ids whose meaning is near the order, best first (score at or above LIKELY), at most `max`. */
export async function likelyFor(tx: Tx, userId: string, order: string, list: readonly SkillText[], max = 3): Promise<{ id: string; score: number }[]> {
  const ranked = rank(order, await vectorsFor(tx, userId, list));
  return ranked.filter((r) => r.score >= LIKELY).slice(0, max);
}

/** Deletes vectors of skills that are gone is done by the FK (ON DELETE CASCADE); this reads one user's rows for tests. */
export const vectorRows = (tx: Tx, skillIds: string[]) =>
  tx.select().from(skillVectors).where(and(inArray(skillVectors.skillId, skillIds), eq(skillVectors.method, METHOD)));
