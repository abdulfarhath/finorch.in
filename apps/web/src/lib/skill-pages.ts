/**
 * Read side of the Agents, Skills and Sub-agent / Skill pages (B7.5, docs/09 §1). Structure only:
 * skill files hold bind names, labels, roles and gate kinds, never a value (R2).
 */
import { createHash } from "node:crypto";
import {
  Archive, Bot, CircleCheck, CircleDashed, FileChartColumn, Landmark, Lightbulb, ListChecks, ShoppingCart, StepForward, Users,
  type LucideIcon,
} from "lucide-react";
import {
  type SkillContent, type SkillRow, type Tx, and, contentHash, desc, eq, inArray, loadVerifiedSkill, runs, skillFiles, skills,
} from "@orchesh/db";
import { type Autonomy, type RecipeStep, zFieldmap, zGates, zRecipe } from "@orchesh/shared";
import { blobStoreFromEnv } from "@orchesh/vault";

type Tone = "green" | "amber" | "red" | "dim";
export type StatusWord = { icon: LucideIcon; word: string; tone: Tone };

const ICONS: Record<string, LucideIcon> = {
  bot: Bot, landmark: Landmark, "shopping-cart": ShoppingCart, "file-bar-chart": FileChartColumn, users: Users,
};
const COLOURS: Record<string, string> = { teal: "#0F766E", amber: "#B45309", violet: "#7C3AED", rose: "#BE123C" };

/** agents.icon / agents.colour names → AgentAvatar props (A-07). Unknown names fall back to the bot tile. */
export const agentLook = (a: { icon: string; colour: string }) => ({
  icon: ICONS[a.icon] ?? Bot,
  color: COLOURS[a.colour] ?? "var(--purple-bright)",
});

/** Autonomy = icon + word + colour (docs/09 U3). Amber stays for "needs you", so no level uses it. */
export const AUTONOMY: Record<Autonomy, StatusWord> = {
  suggest: { icon: Lightbulb, word: "Suggest", tone: "dim" },
  fill_pause_page: { icon: StepForward, word: "Fill + pause per page", tone: "green" },
  fill_all_review: { icon: ListChecks, word: "Fill all + review", tone: "green" },
};

/** skills.status (draft | approved | retired). */
export const VERSION_STATUS: Record<string, StatusWord> = {
  approved: { icon: CircleCheck, word: "Live", tone: "green" },
  retired: { icon: Archive, word: "Retired", tone: "dim" },
  draft: { icon: CircleDashed, word: "Draft", tone: "dim" },
};

export const shortHash = (h: string) => h.slice(0, 12);
export const fmtDate = (d: Date | null) => (d ? d.toISOString().slice(0, 16).replace("T", " ") : "—");

/** Expect of a step in plain words (what code checks after the action, R5). */
export const expectText = (s: RecipeStep) => {
  const x = s.expect;
  if (!x) return "—";
  return [
    x.state && `state ${x.state}`, x.no_field_error && "no field error",
    x.next_page && `next page ${x.next_page}`, x.visible_label && `shows "${x.visible_label}"`,
  ].filter(Boolean).join(", ") || "—";
};

/** The sub-agent's live (approved) skill row, if any. */
export async function liveSkillRow(tx: Tx, subagentId: string): Promise<SkillRow | null> {
  const [s] = await tx.select().from(skills).where(and(eq(skills.subagentId, subagentId), eq(skills.status, "approved")));
  return s ?? null;
}

/** Live files, verified like a run would (status, signature, bytes, hash). Null when there is none or it fails. */
export async function liveFiles(tx: Tx, subagentId: string): Promise<{ skill: SkillRow; files: SkillContent } | null> {
  const row = await liveSkillRow(tx, subagentId);
  if (!row) return null;
  const v = await loadVerifiedSkill(tx, row.id).catch(() => null);
  return v ? { skill: v.skill, files: { recipe: v.recipe, fieldmap: v.fieldmap, gates: v.gates } } : null;
}

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/**
 * Files of any stored version (retired ones too, for the history diff). Bytes are checked against skill_files
 * and the content hash; null on any mismatch. Display only: a run always goes through loadVerifiedSkill.
 */
// shortcut: blob key `u/<user>/skills/<skill>/<path>` and the byte checks are copied from packages/db/src/skills.ts (readVerifiedFiles is not exported) — upgrade: export a `readSkillVersionFiles(tx, skill)` from skills.ts and call it here
export async function versionFiles(tx: Tx, skill: SkillRow): Promise<SkillContent | null> {
  const rows = await tx.select({ path: skillFiles.path, sha256: skillFiles.sha256 }).from(skillFiles)
    .where(eq(skillFiles.skillId, skill.id));
  const blobs = blobStoreFromEnv();
  const parsed: Record<string, unknown> = {};
  for (const r of rows) {
    const b = await blobs.get(`u/${skill.userId}/skills/${skill.id}/${r.path}`).catch(() => null);
    if (!b || sha256(b) !== r.sha256) return null;
    try { parsed[r.path] = JSON.parse(b.toString("utf8")); } catch { return null; }
  }
  if (contentHash(rows) !== skill.contentHash) return null;
  const recipe = zRecipe.safeParse(parsed["recipe.json"]);
  const fieldmap = zFieldmap.safeParse(parsed["fieldmap.json"]);
  const gates = zGates.safeParse(parsed["gates.json"]);
  return recipe.success && fieldmap.success && gates.success
    ? { recipe: recipe.data, fieldmap: fieldmap.data, gates: gates.data } : null;
}

/** Latest run per sub-agent (any of its versions): status + time, for the agent page. */
export async function lastRuns(tx: Tx, subagentIds: string[]) {
  const out = new Map<string, { status: typeof runs.$inferSelect.status; at: Date }>();
  if (!subagentIds.length) return out;
  // shortcut: reads every run of these sub-agents and keeps the newest in JS — upgrade: `distinct on (subagent_id)` query
  const rows = await tx.select({ subagentId: skills.subagentId, status: runs.status, at: runs.createdAt }).from(runs)
    .innerJoin(skills, eq(skills.id, runs.skillId))
    .where(inArray(skills.subagentId, subagentIds))
    .orderBy(desc(runs.createdAt));
  for (const r of rows) if (!out.has(r.subagentId)) out.set(r.subagentId, { status: r.status, at: r.at });
  return out;
}
