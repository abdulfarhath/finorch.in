/**
 * FX5.6 Finish: the run's saved steps become a DRAFT skill (status draft, unsigned) under a new soldier, and the chat
 * gets a `result` card with the name field and [Save] (loop 9.6), which saves and signs it (approveAndSign, R8) as
 * soldier v1 under the placed officer.
 *
 * Draft form (the save page reads it with versionFiles + loadDraft): a `skills` row written by `writeSkillVersion`
 * (canonical recipe.json / fieldmap.json / gates.json bytes in the BlobStore, sha256 per file, content hash) under a
 * `subagents` row placed under the chat's agent, else the agent of the site (CORE2-5 RN-2, `suggestPlacement`), and
 * `runs.skill_id` = the draft (written in the same tx that ends the run, so the replay loop never loads it).
 */
import { agents, and, approveAndSign, audit, chatAgentSkill, eq, isNull, RunError, runs, setChatAgentSkill, subagents, transition, writeSkillVersion, type Tx } from "@orchesh/db";
import { ENUMS, type Recipe, type RecipeStep, SKILL_MSG_TERMS } from "@orchesh/shared";
import { keywordTokens } from "../teach-check";
import { draftPlace } from "../teach";
import { appendRunCard, resultCard } from "./replay-cards";
import { skillFilesOf } from "./step-saver";
import { similarSkill, type SimilarSkill } from "../similar-skill";
import { finderCandidate } from "../skills/find/near";
import type { FinishExtend, FinishExtendResult } from "./extend-types";
import { draftSteps, tagsOfRun, type PageSeen } from "./learn-v4";
import { goalForDraft } from "../skills/goal";

const slugify = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "subagent";
const freeSlug = (name: string, taken: string[]) => {
  const set = new Set(taken);
  const base = slugify(name);
  for (let i = 1; ; i++) {
    const s = i === 1 ? base : `${base}-${i}`;
    if (!set.has(s)) return s;
  }
};

/** Soldier name from the order when the tidy call gave none: the first words, no values beyond what the user typed. */
const nameOf = (goal: string) => goal.replace(/\s+/g, " ").trim().split(" ").slice(0, 4).join(" ").slice(0, 40) || SKILL_MSG_TERMS.newName;

interface DraftInput {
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
  /** CORE2-3: recipe v2 (file format 4) fields; the steps here replace `steps` (page ids, strict names, kinds). */
  v4?: Pick<Recipe, "format" | "params" | "start" | "pages" | "steps">;
  /**
   * CORE2-3 follow-up: with no `v4` (demo, Recorder import), the draft is made format 4 here by the same `toFormat4`
   * the learning run uses: the run's start page and what each page signature looked like (the recording's snapshots).
   */
  startUrl?: string;
  pageOf?: Readonly<Record<string, PageSeen>>;
}

/**
 * Writes the draft, ends the run (`done`) and appends the result card with [Save], all in the caller's tx.
 * Returns the draft skill id. Throws SkillIntegrityError when the steps do not form a valid skill.
 */
/** D-rev25 (3): the re-learn's draft as the next version of `old` (writeDraft's tail, without a new subagent). */
async function relearnDraft(
  tx: Tx, d: DraftInput, recipe: Recipe, steps: Recipe["steps"], fieldmap: unknown, gates: unknown, old: { id: string; agentId: string; name: string }, goal: GoalFile,
): Promise<string> {
  const skill = await writeSkillVersion(tx, { userId: d.userId, subagentId: old.id, files: { "recipe.json": { ...recipe, name: old.name.slice(0, 40) }, "fieldmap.json": fieldmap, "gates.json": gates, ...goal } as never });
  return endWithDraft(tx, d, steps, skill.id, { name: old.name, agentId: old.agentId });
}

/** D-goal1: the draft's goal.json, as a files entry (none when no goal could be made: the draft is saved goal-less, as before). */
type GoalFile = { "goal.json"?: unknown };
async function goalFile(tx: Tx, o: Parameters<typeof goalForDraft>[1]): Promise<GoalFile> {
  const goal = await tx.transaction((sp) => goalForDraft(sp, o)).catch(() => null);
  return goal ? { "goal.json": goal } : {};
}

export async function writeDraft(tx: Tx, d: DraftInput): Promise<string> {
  const name = (d.name?.trim() || nameOf(d.goal)).slice(0, 40);
  // Every saved skill is a parameterised format 4 recipe (SPEC-5 §5.2): a draft without one is normalised here.
  const made = d.v4 ? undefined : draftSteps({ steps: d.steps, startUrl: d.startUrl, host: d.domains[0], pageOf: d.pageOf ?? {}, tagOf: await tagsOfRun(tx, d.runId) });
  const v4 = d.v4 ?? made?.v4;
  const steps = v4?.steps ?? made?.steps ?? d.steps;
  const recipe: Recipe = v4
    ? { format: 4, name, domains: d.domains, params: v4.params, start: v4.start, pages: v4.pages, steps, questions: [] }
    : { name, domains: d.domains, steps, questions: [] };
  const { fieldmap, gates } = skillFilesOf(steps, d.labels);

  // CORE2-5 RN-2: the chat's agent (chats.agent_id of the run's chat; else the order's hint), else the agent of the
  // site. D-rev20 (review 8): else the draft waits under a candidate and the result card asks once (no new officer per
  // learning run; a new officer only when the user has none). No word-overlap guess.
  const [own] = await tx.select({ chatId: runs.chatId, ls: runs.loopState }).from(runs).where(eq(runs.id, d.runId)).limit(1);
  // D-rev25 (3): a re-learn is saved as the next version of the skill it re-learns (same subagent, same agent): its
  // failed replays stay on the old version, so it is not due any more, and route_skill reads the new version.
  const relearnOf = own?.ls?.training?.relearnOf;
  const [old] = relearnOf ? await tx.select({ id: subagents.id, agentId: subagents.agentId, name: subagents.name }).from(subagents).where(and(eq(subagents.id, relearnOf), isNull(subagents.mergedInto))).limit(1) : []; // a merged-away skill takes no next version: the draft is a new skill
  // D-goal1 (two-part skills): the goal part (kind, value names, site-free outline) beside the site way. A run that learned a
  // new site way of a saved goal (tr.goalFrom) keeps that goal's id; a re-learn keeps its skill's own goal id.
  const goal = await goalFile(tx, { recipe, action: own?.ls?.orderAction, goalFrom: own?.ls?.training?.goalFrom, ...(old ? { sameSkill: old.id } : {}) });
  if (old) return relearnDraft(tx, d, recipe, steps, fieldmap, gates, old, goal);
  const chat = own?.chatId ? await chatAgentSkill(tx, own.chatId) : null;
  const hint = chat?.agentId ?? d.agentId;
  const chatAgent = hint ? (await tx.select({ id: agents.id }).from(agents).where(eq(agents.id, hint)))[0]?.id : undefined;
  const place = await draftPlace(tx, recipe, chatAgent ?? null);
  const ask = "create" in place ? null : place.ask;
  let agentId = "create" in place ? undefined : place.agentId;
  if (!agentId) {
    // shortcut: with no officer at all the soldier goes under a new officer named after the task (no " officer" suffix: the UI adds the word) (the save page can move it) — upgrade: a draft placement with no officer row until [save and sign]
    const all = await tx.select({ slug: agents.slug }).from(agents);
    const [a] = await tx.insert(agents).values({
      userId: d.userId, name, slug: freeSlug(name, all.map((x) => x.slug)),
      colour: ENUMS.agentPalette[all.length % ENUMS.agentPalette.length]!, icon: "bot", keywords: [...keywordTokens([name])].slice(0, 10),
    }).returning({ id: agents.id });
    agentId = a!.id;
  }
  // R-6: the chat now works under this agent (its skill is set on [Save]). Not while the user is still asked.
  if (own?.chatId && !chat?.agentId && !ask) await setChatAgentSkill(tx, own.chatId, { agentId });
  const taken = (await tx.select({ slug: subagents.slug }).from(subagents).where(eq(subagents.agentId, agentId))).map((x) => x.slug);
  const keywords = [...new Set([...(d.keywords ?? []), ...keywordTokens([name])])].map((k) => k.toLowerCase().slice(0, 40)).slice(0, 10);
  const [sub] = await tx.insert(subagents).values({
    // The order itself is the first example, so the same order routes to this soldier (keyword router, 0 tokens).
    userId: d.userId, agentId, name, slug: freeSlug(name, taken), keywords, examples: [d.goal.replace(/\s+/g, " ").trim().slice(0, 200)].filter(Boolean),
  }).returning({ id: subagents.id });

  const skill = await writeSkillVersion(tx, { userId: d.userId, subagentId: sub!.id, files: { "recipe.json": recipe, "fieldmap.json": fieldmap, "gates.json": gates, ...goal } });
  // D-fixg: a saved skill of the same site and the same action already exists: the card offers [Update] / [Save as new].
  // FIND: the finder's best skill for this order (its own past orders, its description; no model call) is offered first;
  // the site-and-action rule below stays the one rule and the one update path (updateFromDraft re-checks it).
  const near = await finderCandidate(tx, d.goal, sub!.id);
  const base = { userId: d.userId, domains: d.domains, action: own?.ls?.orderAction, excludeSubagentId: sub!.id };
  const similar = (near ? await similarSkill(tx, { ...base, only: near }) : null) ?? await similarSkill(tx, base);
  return endWithDraft(tx, d, steps, skill.id, { name, agentId, ...(ask ? { ask } : {}), ...(similar ? { similar } : {}) });
}

/** The run ends `done` with its draft, and the result card with [Save] (the draft's name and agent). */
async function endWithDraft(
  tx: Tx, d: DraftInput, steps: Recipe["steps"], skillId: string, o: { name: string; agentId: string; ask?: unknown; similar?: SimilarSkill },
): Promise<string> {
  const skill = { id: skillId };
  const { name, agentId, ask, similar } = o;
  const [run] = await tx.select({ status: runs.status, loopState: runs.loopState }).from(runs).where(eq(runs.id, d.runId)).for("update");
  if (run && run.status !== "running" && run.status !== "ready_to_submit") await transition(tx, d.runId, "running");
  const ls = { ...(run?.loopState ?? {}), draftSkillId: skill.id, stepsExpected: steps.length };
  if (ls.training) ls.training = { ...ls.training, phase: "done" };
  await tx.update(runs).set({ skillId: skill.id, loopState: ls }).where(eq(runs.id, d.runId));
  await transition(tx, d.runId, "done");

  const yours = steps.filter((s) => s.gate || s.by === "you").length;
  const description = [`${steps.length} steps saved, ${yours} yours (gates and steps you did).`, d.note].filter(Boolean).join(" ").slice(0, 160);
  // loop 9.6: the learning run's result card carries the name field and [Save] (no save_subagent card).
  const card = await resultCard(tx, d.runId, description);
  const save = { draftSkillId: skill.id, name: name.length >= 2 ? name : SKILL_MSG_TERMS.nameWithWord(name), agentId, ...(ask ? { choices: ask as never } : {}), ...(similar ? { similar } : {}) };
  await appendRunCard(tx, d.userId, d.sessionId, { ...card, data: { ...(card.data as object), save } });
  return skill.id;
}

// ── EXT: the end of an extend run ──────────────────────────────────────────

/**
 * The extend run ends `done` with its draft kept in its loop state (names and steps only): the skill's own steps byte for byte,
 * the tidied new ones, the declared loop. No skill row is written until the owner chooses (finishExtend). In the caller's tx.
 */
export async function endExtend(
  tx: Tx, d: { userId: string; runId: string },
  draft: { recipe: unknown; fieldmap: unknown; gates: unknown; oldSteps: RecipeStep[]; newSteps: RecipeStep[]; name: string; note?: string },
): Promise<void> {
  const [run] = await tx.select({ status: runs.status, loopState: runs.loopState }).from(runs).where(eq(runs.id, d.runId)).for("update");
  if (!run?.loopState.training?.extend) throw new RunError("conflict", "This is not an extend run.");
  if (run.status !== "running" && run.status !== "ready_to_submit") await transition(tx, d.runId, "running");
  const training = { ...run.loopState.training, phase: "done" as const, extend: { ...run.loopState.training.extend, draft } };
  await tx.update(runs).set({ loopState: { ...run.loopState, stepsExpected: draft.oldSteps.length + draft.newSteps.length, training } }).where(eq(runs.id, d.runId));
  await transition(tx, d.runId, "done");
}

/**
 * The owner's choice on the extend_result end card (lane X's handler calls it in its own tx):
 *   update: the draft becomes the NEXT version of the same subagent (the relearnDraft path); the old version stays as it was.
 *   new:    a new subagent copied from the old one (agent, keywords, examples) and extended; the old subagent is unchanged.
 *   none:   nothing is written.
 * The click is the owner's approval (R8), so a written version is signed here. Once only: a second call is refused.
 */
export const finishExtend: FinishExtend = async (tx, runId, choice, o) => {
  const [run] = await tx.select({ userId: runs.userId, goal: runs.goal, loopState: runs.loopState }).from(runs).where(eq(runs.id, runId)).for("update");
  const ex = run?.loopState.training?.extend;
  if (!run || !ex || run.userId !== o.userId) throw new RunError("not_found", "This is not an extend run."); // the caller's user must own the run (RLS too)
  if (!ex.draft) throw new RunError("conflict", "This run has not finished yet.");
  if (ex.decided) throw new RunError("conflict", "You already chose for this run.");
  const decide = (decided: "update" | "new" | "none") =>
    tx.update(runs).set({ loopState: { ...run.loopState, training: { ...run.loopState.training!, extend: { ...ex, decided } } } }).where(eq(runs.id, runId));
  if (choice === "none") {
    await decide("none");
    await audit(tx, { userId: run.userId, actor: "user", action: "run.extend.none", target: runId });
    return { choice: "none", written: false } satisfies FinishExtendResult;
  }
  const [old] = await tx.select({ id: subagents.id, agentId: subagents.agentId, name: subagents.name, keywords: subagents.keywords, examples: subagents.examples })
    .from(subagents).where(and(eq(subagents.id, ex.subagentId), isNull(subagents.mergedInto))).limit(1);
  if (!old) throw new RunError("not_found", "The skill this run extended is gone.");
  let target = old.id;
  let name = old.name;
  if (choice === "new") {
    name = (o.name?.trim() || `${old.name} extended`).slice(0, 40);
    const taken = (await tx.select({ slug: subagents.slug }).from(subagents).where(eq(subagents.agentId, old.agentId))).map((x) => x.slug);
    const [sub] = await tx.insert(subagents).values({
      userId: run.userId, agentId: old.agentId, name, slug: freeSlug(name, taken), keywords: old.keywords,
      examples: [...old.examples, (run.goal ?? "").replace(/\s+/g, " ").trim().slice(0, 200)].filter(Boolean).slice(-10),
    }).returning({ id: subagents.id });
    target = sub!.id;
  }
  const d = ex.draft;
  const skill = await writeSkillVersion(tx, { userId: run.userId, subagentId: target, files: { "recipe.json": { ...(d.recipe as object), name }, "fieldmap.json": d.fieldmap, "gates.json": d.gates } as never });
  const signed = await approveAndSign(tx, { skillId: skill.id, userId: run.userId });
  await tx.update(runs).set({ skillId: signed.id, loopState: { ...run.loopState, draftSkillId: signed.id, training: { ...run.loopState.training!, extend: { ...ex, decided: choice } } } }).where(eq(runs.id, runId));
  await audit(tx, { userId: run.userId, actor: "user", action: choice === "update" ? "run.extend.update" : "run.extend.new", target: runId, detail: `${name} v${signed.version}`.slice(0, 200) });
  return { choice, written: true, subagentId: target, skillId: signed.id, version: signed.version } satisfies FinishExtendResult;
};
