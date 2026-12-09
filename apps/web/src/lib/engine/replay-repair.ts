/**
 * Replay repair outcomes (FX6.1, F-12, TRAINING_LOOP §7).
 *
 *  - A repair with the same intent / value / gate (the resolver found the step's target again, by rules or AI)
 *    updates the resolver cache: that happens inside @orchesh/resolver (`win` writes the fingerprint). M5 D4: when the
 *    AI repair found the target under a NEW label, that is noted too (`targetNote`), so the repaired step is saved in
 *    the draft new version (the cache alone is per page signature and goes stale).
 *  - A real change (a gate the saved steps do not have, a field the saved steps do not fill) is noted while the run
 *    goes on (the user does that one step, the run finishes on it). At the end of the run the notes become ONE
 *    DRAFT new skill version (`writeSkillVersion`, status draft, never signed by code: R8), with a change summary
 *    (`change-summary.md`, small model, value-free diff) and a `save_subagent` card the user saves and signs.
 *
 * Notes hold labels, roles, page signatures and gate kinds only (never a value, R2/R3).
 */
import { AiError, call } from "@orchesh/ai-proxy";
import { approveAndSign, eq, skills, subagents, writeSkillVersion, type RepairNote, type SkillContent, type Tx } from "@orchesh/db";
import { SKILL_MSG_TERMS, zAiPurpose, zChangeSummary } from "@orchesh/shared";
import { textCard } from "../orchestrator-chat";
import { auditAs } from "../audit";
import { diffText, parseCandidate, pretty } from "../skill-change";
import { qualityFirst } from "../policy";
import { runTokenCap } from "./explorer";
import { applyNotes } from "./repair-notes";
import { slotGuard } from "../file-slot-name";
import { saveSubagentCard, writeReplayCard } from "./replay-cards";

export { addNote, applyNotes, fieldNote, gateNote, targetNote } from "./repair-notes";

/** The change-summary call's context. Quality runs carry the run's proper cap (the 30k default would stop the call after a long run); OFF passes none (today's default). */
export async function summaryCtx(tx: Tx, userId: string, runId: string): Promise<{ tx: Tx; userId: string; runId: string; runTokenCap?: number }> {
  return { tx, userId, runId, ...(qualityFirst() ? { runTokenCap: await runTokenCap(tx, userId) } : {}) };
}

/**
 * Writes the draft new version for the run's notes and its result card with [Save] (loop 9.6). Returns the draft id, or null when
 * the changed files fail their checks (logged in the audit, the run still finishes). The change-summary AI call runs
 * only here, on a failure path (A7: an unchanged replay makes no AI call).
 */
export async function draftFromNotes(
  tx: Tx,
  r: { userId: string; runId: string; sessionId: string | null; skillId: string; before: SkillContent; notes: RepairNote[]; sign?: boolean },
): Promise<string | null> {
  const [s] = await tx.select({ subagentId: skills.subagentId, name: subagents.name, agentId: subagents.agentId, merged: subagents.mergedInto })
    .from(skills).innerJoin(subagents, eq(subagents.id, skills.subagentId)).where(eq(skills.id, r.skillId)).limit(1);
  if (!s || s.merged) return null; // a merged-away skill takes no new version (round 3)
  const check = r.notes.some((n) => n.kind === "field" && n.role === "file") ? await slotGuard(tx, r.userId, r.runId) : undefined; // fix5 L-2: a file slot is built from the safe builder
  const after = applyNotes(r.before, r.notes, check);
  const checked = parseCandidate(pretty(after));
  if ("errors" in checked) {
    await auditAs(tx, { userId: r.userId, actor: "system" }, "skill.repair.draft_failed", r.runId, Object.keys(checked.errors).join(", "));
    return null;
  }
  const content = checked.content;
  if (r.sign) {
    // CORE2-3 (RC-8, SPEC-5 §5.2): a format 4 run that ended with self-healed targets only: the healed steps are the
    // next version, hashed (writeSkillVersion) and signed (approveAndSign) by code; the run's end proved them (D-core2-33).
    const next = await writeSkillVersion(tx, {
      userId: r.userId, subagentId: s.subagentId,
      files: { "recipe.json": content.recipe, "fieldmap.json": content.fieldmap, "gates.json": content.gates },
    });
    await approveAndSign(tx, { skillId: next.id, userId: r.userId });
    await auditAs(tx, { userId: r.userId, actor: "system" }, "skill.repair.healed", next.id, `run ${r.runId} · v${next.version} · ${r.notes.length} step(s) found again`);
    await writeReplayCard(tx, r.userId, r.sessionId, textCard(SKILL_MSG_TERMS.healed(r.notes.length)));
    return next.id;
  }
  let summary = `${r.notes.length} change${r.notes.length === 1 ? "" : "s"} found while replaying. Check the diff, then save and sign.`;
  try {
    const { output } = await call(
      { purpose: zAiPurpose.enum.summary, prompt: "change-summary", vars: { diff: diffText(r.before, content) }, schema: zChangeSummary },
      await summaryCtx(tx, r.userId, r.runId),
    );
    summary = [output.headline, ...output.changes].join(" · ");
  } catch (e) {
    if (!(e instanceof AiError)) throw e; // AiError: the code-made summary stays; its ai_usage rows commit (R11)
  }
  const draft = await writeSkillVersion(tx, {
    userId: r.userId, subagentId: s.subagentId,
    files: { "recipe.json": content.recipe, "fieldmap.json": content.fieldmap, "gates.json": content.gates },
  });
  await auditAs(tx, { userId: r.userId, actor: "system" }, "skill.repair.draft", draft.id, `run ${r.runId} · v${draft.version} · ${r.notes.length} change(s)`);
  await writeReplayCard(tx, r.userId, r.sessionId, await saveSubagentCard(tx, r.runId, {
    draftSkillId: draft.id, name: s.name, summary, agentId: s.agentId,
  }));
  return draft.id;
}
