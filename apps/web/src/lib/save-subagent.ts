/**
 * [save and sign] (R8), one body for the save page and the chat card (`subagent_save`, loop 4.2): places the trained
 * subagent under the chosen agent (or a new one), names it, then signs the draft through `approveAndSign` (re-hash
 * stored bytes, KeyProvider signature, approved, older approved version retired). Runs inside the caller's
 * transaction: a failed check leaves the draft unsigned and unmoved.
 *
 * Read side (`loadDraft`, `rankPlacement`, FX8.2): a draft = a `skills` row with `status = 'draft'` (approved_at
 * null, no signature), written by `writeSkillVersion` under a subagent the training engine created. Its saved steps
 * are the stored recipe.json (v3 format), read back with the byte + hash checks of `versionFiles`. Structure only:
 * value names, labels, gate kinds; never a value.
 */
import { z } from "zod";
import {
  agents, and, approveAndSign, desc, eq, inArray, isNull, ne, runs, skillFiles, skills, subagents, writeSkillVersion, type SkillContent, type SkillRow, type Tx,
} from "@orchesh/db";
import { ENUMS, SAVE_SUBAGENT_TERMS as T, type Recipe } from "@orchesh/shared";
// Relative import (not "@/"): the node test runner does not resolve the app alias.
import { avatarWhoFor, type AvatarWho } from "../components/Avatar";
import { auditAs } from "./audit";
import { loadAgents } from "./shell-data";
import { liveFiles, versionFiles } from "./skill-pages";
import { keywordTokens, recipeTexts } from "./teach-check";
import { similarSkill } from "./similar-skill";
import { describeSkill } from "./skills/find/describe";

/** Same shape as the `subagent_save` template action (components/templates/actions.ts). */
export const zSave = z.strictObject({
  draftSkillId: z.uuid(),
  name: z.string().trim().min(2).max(40),
  place: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("agent"), agentId: z.uuid() }),
    z.strictObject({ kind: z.literal("new"), name: z.string().trim().min(2).max(40) }),
  ]),
});
type SaveInput = z.infer<typeof zSave>;

/**
 * FIND (layer 2): one small-model call writes the skill version's description (labels only, checked by code). It never stops a
 * save: a model failure or a refused answer leaves no description, and the skill is described the first time it is listed.
 */
async function describeAfterSave(tx: Tx, userId: string, skillId: string): Promise<void> {
  try { await tx.transaction((sp) => describeSkill(sp, { userId }, skillId)); } catch { /* the save stands; the lazy backfill tries again */ }
}

/** A refusal the user can read (draft gone, already signed, agent gone, check failed). */
export class SaveRefused extends Error {}

const slugify = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "subagent";
const freeSlug = (name: string, taken: string[]) => {
  const base = slugify(name);
  const set = new Set(taken);
  for (let i = 1; ; i++) {
    const s = i === 1 ? base : `${base}-${i}`;
    if (!set.has(s)) return s;
  }
};

/** The parts a test can replace (no key store, no blob store). */
export interface SaveDeps {
  sign: typeof approveAndSign;
  files: typeof versionFiles;
}
const realDeps: SaveDeps = { sign: approveAndSign, files: versionFiles };

export async function saveDraft(
  tx: Tx, userId: string, input: SaveInput, deps: SaveDeps = realDeps,
): Promise<{ subagentId: string; skillId: string; version: number; status: string }> {
  const { draftSkillId, name, place } = input;
  const who = { userId, actor: "user" };
  const [skill] = await tx.select().from(skills).where(eq(skills.id, draftSkillId)).for("update");
  if (!skill) throw new SaveRefused(T.notFound);
  if (skill.status !== "draft") throw new SaveRefused(T.notDraft);
  const [sub] = await tx.select().from(subagents).where(eq(subagents.id, skill.subagentId)).for("update");
  if (!sub || sub.mergedInto) throw new SaveRefused(T.notFound); // a skill merged into another takes no new version (round 2, MED-2)
  const others = await tx.select({ id: skills.id, status: skills.status }).from(skills).where(eq(skills.subagentId, sub.id));
  const newVersion = others.some((o) => o.id !== skill.id && o.status !== "draft");

  if (!newVersion) {
    const files = await deps.files(tx, skill);
    if (!files) throw new SaveRefused(T.checkFailed);
    let agentId: string;
    if (place.kind === "agent") {
      const [a] = await tx.select({ id: agents.id }).from(agents).where(eq(agents.id, place.agentId));
      if (!a) throw new SaveRefused(T.agentGone);
      agentId = a.id;
    } else {
      const all = await tx.select({ slug: agents.slug }).from(agents);
      const [a] = await tx.insert(agents).values({
        userId, name: place.name, slug: freeSlug(place.name, all.map((x) => x.slug)),
        colour: ENUMS.agentPalette[all.length % ENUMS.agentPalette.length]!, icon: "bot",
        keywords: [...keywordTokens([place.name, files.recipe.name])].slice(0, 10),
      }).returning({ id: agents.id });
      agentId = a!.id;
      await auditAs(tx, who, "agent.create", agentId);
    }
    if (agentId !== sub.agentId || name !== sub.name) {
      const taken = agentId === sub.agentId ? [] : (await tx.select({ slug: subagents.slug }).from(subagents)
        .where(eq(subagents.agentId, agentId))).map((x) => x.slug);
      await tx.update(subagents).set({
        agentId, name, ...(agentId === sub.agentId ? {} : { slug: freeSlug(name, taken) }),
      }).where(eq(subagents.id, sub.id));
      await auditAs(tx, who, "subagent.place", sub.id, `agent ${agentId}`);
    }
  }

  const signed = await deps.sign(tx, { skillId: skill.id, userId });
  await auditAs(tx, who, "skill.approve", signed.id, `v${signed.version} · ${signed.contentHash.slice(0, 12)}`);
  await describeAfterSave(tx, userId, signed.id);
  return { subagentId: sub.id, skillId: signed.id, version: signed.version, status: signed.status };
}

/**
 * D-fixg: [Update <skill>] on a learning run's result card: the draft becomes the NEXT version of the saved skill of the same site
 * (its name and agent stay; the old version is kept as retired), signed here (the press is the owner's approval, R8). The draft's
 * own skill row is retired, so the run points at the new version. Refused when the skill does not work on the draft's site.
 */
export async function updateFromDraft(
  tx: Tx, userId: string, input: { draftSkillId: string; subagentId: string }, deps: SaveDeps = realDeps,
): Promise<{ subagentId: string; skillId: string; version: number; name: string }> {
  const who = { userId, actor: "user" };
  const [draft] = await tx.select().from(skills).where(eq(skills.id, input.draftSkillId)).for("update");
  if (!draft || draft.userId !== userId) throw new SaveRefused(T.notFound);
  if (draft.status !== "draft") throw new SaveRefused(T.notDraft);
  if (draft.subagentId === input.subagentId) throw new SaveRefused(T.notFound);
  const [target] = await tx.select({ id: subagents.id, name: subagents.name }).from(subagents)
    .where(and(eq(subagents.id, input.subagentId), eq(subagents.userId, userId), isNull(subagents.mergedInto)));
  if (!target) throw new SaveRefused(T.notFound);
  const [own] = await tx.select({ m: subagents.mergedInto }).from(subagents).where(eq(subagents.id, draft.subagentId)).limit(1);
  if (own?.m) throw new SaveRefused(T.notFound);
  const files = await deps.files(tx, draft);
  if (!files) throw new SaveRefused(T.checkFailed);
  // The server decides, never the client's id: the target must be the skill of the same site AND the same action as the draft's run.
  const [from] = await tx.select({ ls: runs.loopState }).from(runs).where(and(eq(runs.skillId, draft.id), eq(runs.userId, userId))).orderBy(desc(runs.createdAt)).limit(1);
  const same = await similarSkill(tx, { userId, domains: files.recipe.domains, action: from?.ls?.orderAction, excludeSubagentId: draft.subagentId, only: target.id });
  if (same?.subagentId !== target.id) throw new SaveRefused(T.notSimilar);
  const next = await writeSkillVersion(tx, {
    userId, subagentId: target.id,
    files: { "recipe.json": { ...files.recipe, name: target.name.slice(0, 40) }, "fieldmap.json": files.fieldmap, "gates.json": files.gates },
  });
  const signed = await deps.sign(tx, { skillId: next.id, userId });
  await tx.update(runs).set({ skillId: signed.id }).where(eq(runs.skillId, draft.id));
  // The draft's placeholder skill (made by the learning run) is of no use now: remove it, so the agents list does not count a skill
  // that has no live version. If something still points at it, it is only retired.
  const gone = await tx.transaction(async (sp) => {
    const [other] = await sp.select({ id: skills.id }).from(skills).where(and(eq(skills.subagentId, draft.subagentId), ne(skills.id, draft.id))).limit(1);
    if (other) return false;
    await sp.delete(skillFiles).where(eq(skillFiles.skillId, draft.id));
    await sp.delete(skills).where(eq(skills.id, draft.id));
    await sp.delete(subagents).where(eq(subagents.id, draft.subagentId));
    return true;
  }).catch(() => false);
  if (!gone) await tx.update(skills).set({ status: "retired" }).where(eq(skills.id, draft.id));
  await auditAs(tx, who, "skill.update", signed.id, `v${signed.version} · ${signed.contentHash.slice(0, 12)}`);
  await describeAfterSave(tx, userId, signed.id);
  return { subagentId: target.id, skillId: signed.id, version: signed.version, name: target.name };
}

/** What the chat card shows after a save: one status line, no redirect (the user stays in the chat). */
export const saveCardResult = (saved: { version: number }, name: string): { status: string } =>
  ({ status: `Saved and signed: ${name} (v${saved.version}). Next time it runs by itself.` });

type PlacementOption = {
  agentId: string;
  name: string;
  who: AvatarWho;
  /** 0–99, best first. */
  pct: number;
  samePortal: boolean;
};

type DraftView = {
  skill: SkillRow;
  subagent: { id: string; name: string; agentId: string };
  files: SkillContent | null;
  /** The training run that wrote this draft, if the engine linked it (runs.skill_id = draft id). */
  runId: string | null;
  /** The subagent already has a signed or retired version: this draft is its next version, placement is fixed. */
  newVersion: boolean;
  placement: PlacementOption[];
  /** Palette a new agent would take (next in order). */
  nextWho: AvatarWho;
};

/**
 * Placement suggestion: the old teach flow's keyword + site overlap (lib/teach.ts suggestPlacement), ranked for every
 * agent instead of only the best. Percent = 60 % shared sites + 40 % shared words (5 words = full).
 */
// shortcut: the percent is a heuristic over the teach-flow score parts, not a calibrated probability — upgrade: tune on real placements
async function rankPlacement(tx: Tx, recipe: Recipe, excludeSubagentId?: string): Promise<PlacementOption[]> {
  const agentList = await loadAgents(tx);
  const words = keywordTokens(recipeTexts(recipe));
  const rows = await tx.select({ id: agents.id, name: agents.name, keywords: agents.keywords }).from(agents);
  const subs = (await tx.select({
    id: subagents.id, agentId: subagents.agentId, name: subagents.name, keywords: subagents.keywords, examples: subagents.examples,
  }).from(subagents).where(isNull(subagents.mergedInto))).filter((s) => s.id !== excludeSubagentId);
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
      agentId: a.id, name: a.name, who: agentList.find((o) => o.id === a.id)?.who ?? "gst", pct, samePortal: dom > 0,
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
  const agentCount = (await tx.select({ id: agents.id }).from(agents)).length;
  return {
    skill, subagent: sub, files, runId: run?.id ?? null, newVersion: !!other,
    placement, nextWho: avatarWhoFor(agentCount),
  };
}
