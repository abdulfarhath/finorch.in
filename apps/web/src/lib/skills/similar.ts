/**
 * L1 (8 Dec 2026): skills found by MEANING, with their vectors stored next to the skill version (`skill_vectors`, RLS
 * on user_id). The vector is made by code inside our server (similar-core.ts: concept folding + character trigrams,
 * measured against a small multilingual neural model: see similar.fixtures.ts and the bench). Cosine runs here in JS:
 * a user has a few dozen skills at most. Labels only go in (R2/R3).
 *
 * Two uses, each one call:
 *  (a) `likelyFor` before route_skill: the skills whose meaning is near the order are marked in the list the model reads;
 *      the model still confirms the fit (code decides the threshold, the AI decides "same / extends / unrelated").
 *  (b) `sameSkillAs` at the end of a learning run: a draft whose steps mean the same as a saved skill on the same
 *      site offers [Update <skill>] instead of a duplicate.
 */
import { createHash } from "node:crypto";
import { and, eq, inArray, skillVectors, type Tx } from "@orchesh/db";
import { cosine, embed, LIKELY, METHOD, rank, SAME_SKILL, skillDoc } from "./similar-core";

export { skillDoc, LIKELY, SAME_SKILL };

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

const sameSite = (a: readonly string[], b: readonly string[]) =>
  a.some((x) => b.some((y) => { const p = x.replace(/^www\./, ""), q = y.replace(/^www\./, ""); return p === q || p.endsWith(`.${q}`) || q.endsWith(`.${p}`); }));

/**
 * (b) The saved skill that means the same as a new draft: same site and a skill-to-skill cosine at or above SAME_SKILL.
 * `draft`: the draft recipe's name, sites and steps. Null when none.
 */
export async function sameSkillAs(
  tx: Tx, userId: string, draft: { name: string; sites: readonly string[]; steps: Parameters<typeof skillDoc>[0]["steps"] }, list: readonly SkillText[],
): Promise<{ id: string; name: string; score: number } | null> {
  const mine = embed(skillDoc(draft));
  const vecs = await vectorsFor(tx, userId, list);
  let best: { id: string; name: string; score: number } | null = null;
  for (const s of list) {
    if (!sameSite(s.sites, draft.sites)) continue;
    const v = vecs.find((x) => x.id === s.id);
    const score = v ? cosine(mine, v.vec) : 0;
    if (score >= SAME_SKILL && (!best || score > best.score)) best = { id: s.id, name: s.name, score };
  }
  return best;
}

/** Deletes vectors of skills that are gone is done by the FK (ON DELETE CASCADE); this reads one user's rows for tests. */
export const vectorRows = (tx: Tx, skillIds: string[]) =>
  tx.select().from(skillVectors).where(and(inArray(skillVectors.skillId, skillIds), eq(skillVectors.method, METHOD)));
