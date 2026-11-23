"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { SkillIntegrityError, agents, approveAndSign, eq, skills, subagents } from "@orchesh/db";
import { ENUMS, SAVE_SOLDIER_TERMS as T } from "@orchesh/shared";
import { auditAs } from "@/lib/audit";
import { withRequestUser } from "@/lib/session";
import { versionFiles } from "@/lib/skill-pages";
import { keywordTokens } from "@/lib/teach-check";

export type SaveState = { error?: string };

/** Same shape as the `subagent_save` template action (components/templates/actions.ts). */
const zSave = z.strictObject({
  draftSkillId: z.uuid(),
  name: z.string().trim().min(2).max(40),
  place: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("agent"), agentId: z.uuid() }),
    z.strictObject({ kind: z.literal("new"), name: z.string().trim().min(2).max(40) }),
  ]),
});

class Refused extends Error {}

const slugify = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "soldier";
const freeSlug = (name: string, taken: string[]) => {
  const base = slugify(name);
  const set = new Set(taken);
  for (let i = 1; ; i++) {
    const s = i === 1 ? base : `${base}-${i}`;
    if (!set.has(s)) return s;
  }
};

function readForm(form: FormData) {
  const place = String(form.get("place") ?? "");
  return {
    draftSkillId: form.get("draftSkillId"),
    name: form.get("name"),
    place: place === "new"
      ? { kind: "new", name: form.get("newOfficer") ?? "" }
      : { kind: "agent", agentId: place.replace(/^agent:/, "") },
  };
}

/**
 * [save and sign] (R8): places the trained soldier under the chosen officer (or a new one), names it, then signs the
 * draft through the existing path `approveAndSign` (re-hash stored bytes, KeyProvider signature, approved, older
 * approved version retired). One transaction: a failed check leaves the draft unsigned and unmoved.
 */
export async function saveSoldier(_prev: SaveState, form: FormData): Promise<SaveState> {
  const raw = readForm(form);
  if (raw.place.kind === "new" && !String(raw.place.name ?? "").trim()) return { error: T.needName };
  const p = zSave.safeParse(raw);
  if (!p.success) return { error: T.invalid };
  const { draftSkillId, name, place } = p.data;
  let subagentId: string;
  try {
    subagentId = await withRequestUser(async (tx, user) => {
      const who = { userId: user.id, actor: "user" };
      const [skill] = await tx.select().from(skills).where(eq(skills.id, draftSkillId)).for("update");
      if (!skill) throw new Refused(T.notFound);
      if (skill.status !== "draft") throw new Refused(T.notDraft);
      const [sub] = await tx.select().from(subagents).where(eq(subagents.id, skill.subagentId)).for("update");
      if (!sub) throw new Refused(T.notFound);
      const others = await tx.select({ id: skills.id, status: skills.status }).from(skills).where(eq(skills.subagentId, sub.id));
      const newVersion = others.some((o) => o.id !== skill.id && o.status !== "draft");

      if (!newVersion) {
        const files = await versionFiles(tx, skill);
        if (!files) throw new Refused(T.checkFailed);
        let agentId: string;
        if (place.kind === "agent") {
          const [a] = await tx.select({ id: agents.id }).from(agents).where(eq(agents.id, place.agentId));
          if (!a) throw new Refused(T.officerGone);
          agentId = a.id;
        } else {
          const all = await tx.select({ slug: agents.slug }).from(agents);
          const [a] = await tx.insert(agents).values({
            userId: user.id, name: place.name, slug: freeSlug(place.name, all.map((x) => x.slug)),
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

      const signed = await approveAndSign(tx, { skillId: skill.id, userId: user.id });
      await auditAs(tx, who, "skill.approve", signed.id, `v${signed.version} · ${signed.contentHash.slice(0, 12)}`);
      return sub.id;
    });
  } catch (e) {
    if (e instanceof Refused) return { error: e.message };
    if (e instanceof SkillIntegrityError) return { error: T.checkFailed };
    throw e;
  }
  revalidatePath("/skills");
  revalidatePath("/runs");
  redirect(`/skills/${subagentId}`);
}

/** [discard]: the draft is retired (never signed, no run can load it). Rows stay for the run that wrote them. */
export async function discardDraft(_prev: SaveState, form: FormData): Promise<SaveState> {
  const id = z.uuid().safeParse(form.get("draftSkillId"));
  if (!id.success) return { error: T.invalid };
  try {
    await withRequestUser(async (tx, user) => {
      const [skill] = await tx.select({ id: skills.id, status: skills.status }).from(skills).where(eq(skills.id, id.data)).for("update");
      if (!skill) throw new Refused(T.notFound);
      if (skill.status !== "draft") throw new Refused(T.notDraft);
      // shortcut: discard = status "retired" (skills.status has no "discarded") — upgrade: a discarded status or delete with the run link cleared
      await tx.update(skills).set({ status: "retired" }).where(eq(skills.id, skill.id));
      await auditAs(tx, { userId: user.id, actor: "user" }, "skill.discard", skill.id);
    });
  } catch (e) {
    if (e instanceof Refused) return { error: e.message };
    throw e;
  }
  revalidatePath("/skills");
  revalidatePath("/runs");
  redirect("/skills");
}
