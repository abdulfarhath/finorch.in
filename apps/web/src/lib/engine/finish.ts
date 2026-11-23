/**
 * FX5.6 Finish: the run's saved steps become a DRAFT skill (status draft, unsigned) under a new soldier, and the chat
 * gets a `save_subagent` card linking /skills/save/<draftSkillId>, where [save and sign] (approveAndSign, R8) makes it
 * soldier v1 under the chosen officer.
 *
 * Draft form (the save page reads it with versionFiles + loadDraft): a `skills` row written by `writeSkillVersion`
 * (canonical recipe.json / fieldmap.json / gates.json bytes in the BlobStore, sha256 per file, content hash) under a
 * `subagents` row placed under the best-matching officer (keyword + site overlap, `suggestPlacement`), and
 * `runs.skill_id` = the draft (written in the same tx that ends the run, so the replay loop never loads it).
 */
import { agents, eq, runs, subagents, transition, writeSkillVersion, type Tx } from "@orchesh/db";
import { ENUMS, type Recipe, type RecipeStep } from "@orchesh/shared";
import { keywordTokens } from "../teach-check";
import { suggestPlacement } from "../teach";
import { appendRunCard } from "./replay-cards";
import { skillFilesOf } from "./step-saver";

const slugify = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "soldier";
const freeSlug = (name: string, taken: string[]) => {
  const set = new Set(taken);
  const base = slugify(name);
  for (let i = 1; ; i++) {
    const s = i === 1 ? base : `${base}-${i}`;
    if (!set.has(s)) return s;
  }
};

/** Soldier name from the order when the tidy call gave none: the first words, no values beyond what the user typed. */
const nameOf = (goal: string) => goal.replace(/\s+/g, " ").trim().split(" ").slice(0, 4).join(" ").slice(0, 40) || "New soldier";

export interface DraftInput {
  userId: string;
  runId: string;
  sessionId: string;
  goal: string;
  steps: RecipeStep[];
  domains: string[];
  /** Officer hint from the chat (used when it exists). */
  agentId?: string;
  name?: string;
  keywords?: string[];
  /** value name -> label (session labels). */
  labels: Map<string, string>;
  /** Shown on the card (tidy failed, step limit ...). */
  note?: string;
}

/**
 * Writes the draft, ends the run (`done`) and appends the save_subagent card, all in the caller's tx.
 * Returns the draft skill id. Throws SkillIntegrityError when the steps do not form a valid skill.
 */
export async function writeDraft(tx: Tx, d: DraftInput): Promise<string> {
  const name = (d.name?.trim() || nameOf(d.goal)).slice(0, 40);
  const recipe: Recipe = { name, domains: d.domains, steps: d.steps, questions: [] };
  const { fieldmap, gates } = skillFilesOf(d.steps, d.labels);

  // Placement: the chat's hint, else the best keyword + site overlap, else a new officer named after the task.
  const best = await suggestPlacement(tx, recipe);
  let agentId = d.agentId && (await tx.select({ id: agents.id }).from(agents).where(eq(agents.id, d.agentId)))[0]?.id;
  agentId ??= best.agentId ?? undefined;
  if (!agentId) {
    // shortcut: with no officer at all the soldier goes under a new officer named after the task (the save page can move it) — upgrade: a draft placement with no officer row until [save and sign]
    const all = await tx.select({ slug: agents.slug }).from(agents);
    const [a] = await tx.insert(agents).values({
      userId: d.userId, name: `${name} officer`.slice(0, 40), slug: freeSlug(name, all.map((x) => x.slug)),
      colour: ENUMS.officerPalette[all.length % ENUMS.officerPalette.length]!, icon: "bot", keywords: [...keywordTokens([name])].slice(0, 10),
    }).returning({ id: agents.id });
    agentId = a!.id;
  }
  const taken = (await tx.select({ slug: subagents.slug }).from(subagents).where(eq(subagents.agentId, agentId))).map((x) => x.slug);
  const keywords = [...new Set([...(d.keywords ?? []), ...keywordTokens([name])])].map((k) => k.toLowerCase().slice(0, 40)).slice(0, 10);
  const [sub] = await tx.insert(subagents).values({
    // The order itself is the first example, so the same order routes to this soldier (keyword router, 0 tokens).
    userId: d.userId, agentId, name, slug: freeSlug(name, taken), keywords, examples: [d.goal.replace(/\s+/g, " ").trim().slice(0, 200)].filter(Boolean),
  }).returning({ id: subagents.id });

  const skill = await writeSkillVersion(tx, { userId: d.userId, subagentId: sub!.id, files: { "recipe.json": recipe, "fieldmap.json": fieldmap, "gates.json": gates } });

  const [run] = await tx.select({ status: runs.status, loopState: runs.loopState }).from(runs).where(eq(runs.id, d.runId)).for("update");
  if (run && run.status !== "running" && run.status !== "ready_to_submit") await transition(tx, d.runId, "running");
  const ls = { ...(run?.loopState ?? {}), draftSkillId: skill.id, stepsExpected: d.steps.length };
  if (ls.training) ls.training = { ...ls.training, phase: "done" };
  await tx.update(runs).set({ skillId: skill.id, loopState: ls }).where(eq(runs.id, d.runId));
  await transition(tx, d.runId, "done");

  const yours = d.steps.filter((s) => s.gate || s.by === "you").length;
  const description = [`${d.steps.length} steps saved, ${yours} yours (gates and steps you did).`, d.note].filter(Boolean).join(" ").slice(0, 160);
  const placement = [
    ...(agentId ? [{ agentId, score: Math.min(1, Math.max(0.05, best.agentId === agentId ? best.score / 8 : 0.5)) }] : []),
    { newAgentName: `${name} officer`.slice(0, 40), score: 0 },
  ].slice(0, 3);
  await appendRunCard(tx, d.userId, d.sessionId, {
    t: "save_subagent", v: 1, data: { draftSkillId: skill.id, name: name.length >= 2 ? name : `${name} soldier`, description, placement },
  });
  return skill.id;
}
