/**
 * Read side of "save the new soldier" (FX8.2, SaveSoldier.html).
 *
 * A draft = a `skills` row with `status = 'draft'` (approved_at null, no signature), written by `writeSkillVersion`
 * under a sub-agent the training engine created. Its saved steps are the stored recipe.json (v3 format), read back
 * with the byte + hash checks of `versionFiles`. Structure only: value names, labels, gate kinds; never a value.
 */
import { agents, and, desc, eq, inArray, ne, runs, skills, subagents, type SkillContent, type SkillRow, type Tx } from "@orchesh/db";
import type { Recipe } from "@orchesh/shared";
import { avatarWhoFor, type AvatarWho } from "@/components/Avatar";
import { loadOfficers } from "./shell-data";
import { liveFiles, versionFiles } from "./skill-pages";
import { keywordTokens, recipeTexts } from "./teach-check";

export type PlacementOption = {
  agentId: string;
  name: string;
  who: AvatarWho;
  /** 0–99, best first. */
  pct: number;
  samePortal: boolean;
};

export type DraftView = {
  skill: SkillRow;
  subagent: { id: string; name: string; agentId: string };
  files: SkillContent | null;
  /** The training run that wrote this draft, if the engine linked it (runs.skill_id = draft id). */
  runId: string | null;
  /** The soldier already has a signed or retired version: this draft is its next version, placement is fixed. */
  newVersion: boolean;
  placement: PlacementOption[];
  /** Palette a new officer would take (next in order). */
  nextWho: AvatarWho;
};

/**
 * Placement suggestion: the old teach flow's keyword + site overlap (lib/teach.ts suggestPlacement), ranked for every
 * officer instead of only the best. Percent = 60 % shared sites + 40 % shared words (5 words = full).
 */
// shortcut: the percent is a heuristic over the teach-flow score parts, not a calibrated probability — upgrade: tune on real placements
export async function rankPlacement(tx: Tx, recipe: Recipe, excludeSubagentId?: string): Promise<PlacementOption[]> {
  const officers = await loadOfficers(tx);
  const words = keywordTokens(recipeTexts(recipe));
  const rows = await tx.select({ id: agents.id, name: agents.name, keywords: agents.keywords }).from(agents);
  const subs = (await tx.select({
    id: subagents.id, agentId: subagents.agentId, name: subagents.name, keywords: subagents.keywords, examples: subagents.examples,
  }).from(subagents)).filter((s) => s.id !== excludeSubagentId);
  const domains = new Map<string, string[]>();
  for (const s of subs) {
    const live = await liveFiles(tx, s.id);
    if (live) domains.set(s.id, live.files.recipe.domains);
  }
  const out = rows.map((a) => {
    const mine = subs.filter((s) => s.agentId === a.id);
    const vocab = keywordTokens([a.name, ...a.keywords, ...mine.flatMap((s) => [s.name, ...s.keywords, ...s.examples])]);
    const kw = [...words].filter((w) => vocab.has(w)).length;
    const dom = [...new Set(mine.flatMap((s) => domains.get(s.id) ?? []))].filter((d) => recipe.domains.includes(d)).length;
    const pct = Math.min(99, Math.round(100 * (0.6 * (dom / Math.max(1, recipe.domains.length)) + 0.4 * Math.min(1, kw / 5))));
    return {
      agentId: a.id, name: a.name, who: officers.find((o) => o.id === a.id)?.who ?? "gst", pct, samePortal: dom > 0,
    };
  });
  return out.sort((x, y) => y.pct - x.pct);
}

/** The draft with its saved steps and placement options; null when it is not this user's skill. */
export async function loadDraft(tx: Tx, skillId: string): Promise<DraftView | null> {
  const [skill] = await tx.select().from(skills).where(eq(skills.id, skillId));
  if (!skill) return null;
  const [sub] = await tx.select({ id: subagents.id, name: subagents.name, agentId: subagents.agentId })
    .from(subagents).where(eq(subagents.id, skill.subagentId));
  if (!sub) return null;
  const files = await versionFiles(tx, skill);
  const [run] = await tx.select({ id: runs.id }).from(runs).where(eq(runs.skillId, skill.id)).orderBy(desc(runs.createdAt)).limit(1);
  const [other] = await tx.select({ id: skills.id }).from(skills)
    .where(and(eq(skills.subagentId, sub.id), ne(skills.id, skill.id), inArray(skills.status, ["approved", "retired"]))).limit(1);
  const placement = files ? await rankPlacement(tx, files.recipe, sub.id) : [];
  const officerCount = (await tx.select({ id: agents.id }).from(agents)).length;
  return {
    skill, subagent: sub, files, runId: run?.id ?? null, newVersion: !!other,
    placement, nextWho: avatarWhoFor(officerCount),
  };
}
