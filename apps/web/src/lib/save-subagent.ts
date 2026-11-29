/**
 * [save and sign] (R8), one body for the save page and the chat card (`subagent_save`, loop 4.2): places the trained
 * subagent under the chosen agent (or a new one), names it, then signs the draft through `approveAndSign` (re-hash
 * stored bytes, KeyProvider signature, approved, older approved version retired). Runs inside the caller's
 * transaction: a failed check leaves the draft unsigned and unmoved.
 */
import { z } from "zod";
import { agents, approveAndSign, eq, skills, subagents, type Tx } from "@orchesh/db";
import { ENUMS, SAVE_SOLDIER_TERMS as T } from "@orchesh/shared";
import { auditAs } from "./audit";
import { versionFiles } from "./skill-pages";
import { keywordTokens } from "./teach-check";

/** Same shape as the `subagent_save` template action (components/templates/actions.ts). */
export const zSave = z.strictObject({
  draftSkillId: z.uuid(),
  name: z.string().trim().min(2).max(40),
  place: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("agent"), agentId: z.uuid() }),
    z.strictObject({ kind: z.literal("new"), name: z.string().trim().min(2).max(40) }),
  ]),
});
export type SaveInput = z.infer<typeof zSave>;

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
  if (!sub) throw new SaveRefused(T.notFound);
  const others = await tx.select({ id: skills.id, status: skills.status }).from(skills).where(eq(skills.subagentId, sub.id));
  const newVersion = others.some((o) => o.id !== skill.id && o.status !== "draft");

  if (!newVersion) {
    const files = await deps.files(tx, skill);
    if (!files) throw new SaveRefused(T.checkFailed);
    let agentId: string;
    if (place.kind === "agent") {
      const [a] = await tx.select({ id: agents.id }).from(agents).where(eq(agents.id, place.agentId));
      if (!a) throw new SaveRefused(T.officerGone);
      agentId = a.id;
    } else {
      const all = await tx.select({ slug: agents.slug }).from(agents);
      const [a] = await tx.insert(agents).values({
        userId, name: place.name, slug: freeSlug(place.name, all.map((x) => x.slug)),
        colour: ENUMS.officerPalette[all.length % ENUMS.officerPalette.length]!, icon: "bot",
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
  return { subagentId: sub.id, skillId: signed.id, version: signed.version, status: signed.status };
}

/** What the chat card shows after a save: one status line, no redirect (the user stays in the chat). */
export const saveCardResult = (saved: { version: number }, name: string): { status: string } =>
  ({ status: `Saved and signed: ${name} (v${saved.version}). Next time it runs by itself.` });
