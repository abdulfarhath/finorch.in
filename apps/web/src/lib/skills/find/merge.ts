/**
 * FIND layer 5: merge two saved skills that do the same task. The owner keeps one (`keepId`); the other (`dropId`) is retired,
 * never deleted: its ways of asking (order_phrasings, the description's examples) move to the kept skill, its approved
 * versions become `retired` and `merged_into` points at the kept skill. Signing is unchanged: no hash, signature, file or
 * status of the KEPT skill is touched, and the retired versions keep theirs (R8). Owner check in code (user_id of both rows) on top
 * of RLS; one audit row.
 */
import { and, desc, eq, inArray, isNotNull, isNull, isTerminal, orderPhrasings, runs, skills, sql, subagents, chats, workflows, workflowVersions, type Tx } from "@orchesh/db";
import { auditAs } from "../../audit";
import { EXAMPLES_KEPT } from "./describe-check";

export class MergeRefused extends Error {}

export async function mergeSkills(
  tx: Tx, userId: string, input: { keepId: string; dropId: string },
): Promise<{ kept: string; moved: number; examples: number }> {
  const { keepId, dropId } = input;
  if (keepId === dropId) throw new MergeRefused("same skill");
  const subs = await tx.select().from(subagents).where(inArray(subagents.id, [keepId, dropId])).for("update");
  const keep = subs.find((s) => s.id === keepId);
  const drop = subs.find((s) => s.id === dropId);
  // RLS already hides another user's rows; the owner check is repeated here so a policy slip cannot merge someone else's skill.
  if (!keep || !drop || keep.userId !== userId || drop.userId !== userId) throw new MergeRefused("not found");
  if (keep.mergedInto || drop.mergedInto) throw new MergeRefused("already merged");
  const live = await tx.select().from(skills).where(and(eq(skills.subagentId, keepId), eq(skills.status, "approved"), isNotNull(skills.kmsSignature)));
  if (!live[0]) throw new MergeRefused("the skill to keep has no saved version");

  // A live run of the dropped skill (a replay, or a learning run that re-learns or extends it) would write into a retired skill: refused.
  const open = await tx.select({ status: runs.status }).from(runs).leftJoin(skills, eq(skills.id, runs.skillId)).where(and(
    eq(runs.userId, userId),
    sql`(${skills.subagentId} = ${dropId} or ${runs.loopState}->'training'->>'relearnOf' = ${dropId} or ${runs.loopState}->'training'->'extend'->>'subagentId' = ${dropId})`,
  ));
  if (open.some((r) => !isTerminal(r.status))) throw new MergeRefused("a run of the skill to drop is still active");

  // A workflow block that names the dropped skill would fail at run time (integ LOW 5): the owner repoints it first. Only the
  // newest version of a workflow that is not archived can run, so only that one counts.
  const [used] = await tx.select({ id: workflows.id }).from(workflows).innerJoin(workflowVersions, eq(workflowVersions.workflowId, workflows.id))
    .where(and(
      eq(workflows.userId, userId), eq(workflows.archived, false),
      sql`${workflowVersions.version} = (select max(v.version) from workflow_versions v where v.workflow_id = ${workflows.id})`,
      sql`exists (select 1 from jsonb_array_elements(${workflowVersions.definition}->'blocks') b where b->>'subagentId' = ${dropId})`,
    )).limit(1);
  if (used) throw new MergeRefused("a workflow uses the skill to drop");

  // 1. The dropped skill's phrasings now answer for the kept skill (a template stays one row per user: it is re-pointed).
  const moved = await tx.update(orderPhrasings).set({ subagentId: keepId, updatedAt: new Date() })
    .where(and(eq(orderPhrasings.subagentId, dropId), eq(orderPhrasings.userId, userId))).returning({ id: orderPhrasings.id });

  // 2. Its examples (the description's, and the router's own examples/keywords) join the kept skill's. Not signed bytes.
  const dropped = await tx.select({ d: skills.description, ex: skills.descExamples }).from(skills)
    .where(and(eq(skills.subagentId, dropId), isNotNull(skills.describedAt))).orderBy(desc(skills.version)).limit(1);
  const extra = [...(dropped[0]?.d ? [dropped[0].d] : []), ...(dropped[0]?.ex ?? [])];
  const seen = new Set(live[0].descExamples.map((e) => e.toLowerCase()));
  const merged = [...live[0].descExamples];
  for (const e of extra) if (!seen.has(e.toLowerCase()) && merged.length < EXAMPLES_KEPT) { seen.add(e.toLowerCase()); merged.push(e); }
  const added = merged.length - live[0].descExamples.length;
  if (added > 0) await tx.update(skills).set({ descExamples: merged }).where(eq(skills.id, live[0].id));
  await tx.update(subagents).set({
    examples: [...new Set([...keep.examples, ...drop.examples])].slice(0, EXAMPLES_KEPT),
    keywords: [...new Set([...keep.keywords, ...drop.keywords])].slice(0, 20),
  }).where(eq(subagents.id, keepId));

  // 3. The dropped skill is retired, never deleted: its live version becomes `retired` (hash and signature stay as they were).
  await tx.update(skills).set({ status: "retired" }).where(and(eq(skills.subagentId, dropId), eq(skills.status, "approved")));
  await tx.update(subagents).set({ mergedInto: keepId }).where(eq(subagents.id, dropId));
  // A skill that was merged INTO the dropped one now points at the kept one (no chain, so a pointer is never a merged-away skill).
  const chained = await tx.update(subagents).set({ mergedInto: keepId }).where(and(eq(subagents.mergedInto, dropId), eq(subagents.userId, userId))).returning({ id: subagents.id });
  await tx.update(chats).set({ subagentId: keepId }).where(and(eq(chats.subagentId, dropId), eq(chats.userId, userId)));
  await auditAs(tx, { userId, actor: "user" }, "skill.merge", dropId, `into ${keepId} · ${moved.length} phrasings · ${added} examples${chained.length ? ` · ${chained.length} earlier merged` : ""}`);
  return { kept: keep.name, moved: moved.length, examples: added };
}

/** The other saved skills of the user a skill can be merged into (names and ids). */
export async function mergeTargets(tx: Tx, exceptId: string): Promise<{ id: string; name: string }[]> {
  return tx.selectDistinct({ id: subagents.id, name: subagents.name }).from(subagents)
    .innerJoin(skills, and(eq(skills.subagentId, subagents.id), eq(skills.status, "approved"), isNotNull(skills.kmsSignature)))
    .where(isNull(subagents.mergedInto))
    .then((rows) => rows.filter((r) => r.id !== exceptId).sort((a, b) => a.name.localeCompare(b.name)));
}
