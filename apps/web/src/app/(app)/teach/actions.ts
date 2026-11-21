"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  SkillIntegrityError, agents, and, approveAndSign, clients, eq, skills, subagents, teachSessions, writeSkillVersion,
  type Tx,
} from "@orchesh/db";
import { auditAs } from "@/lib/audit";
import { requireUser, withRequestUser } from "@/lib/session";
import { TeachError, subagentKeywords, writeDraft } from "@/lib/teach";
import { parseTarget, zTarget } from "./target";

export type TeachActionResult = { error?: string };

const who = (user: { id: string }) => ({ userId: user.id, actor: "user" });
const zId = z.uuid();

const zStart = z.object({ clientId: z.uuid("Choose a client."), target: zTarget.or(z.literal("")) });

/** Opens a Teach session (status recording) and goes to its page. */
export async function startTeach(_prev: TeachActionResult, form: FormData): Promise<TeachActionResult> {
  const p = zStart.safeParse({ clientId: form.get("clientId"), target: form.get("target") ?? "" });
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Invalid request." };
  const t = p.data.target ? parseTarget(p.data.target) : null;
  const id = await withRequestUser(async (tx, user) => {
    const [c] = await tx.select({ id: clients.id, restricted: clients.restricted }).from(clients).where(eq(clients.id, p.data.clientId));
    if (!c) return { error: "Client not found." };
    if (c.restricted) return { error: "This client is restricted. Choose another client." };
    let agentId: string | null = null;
    let subagentId: string | null = null;
    if (t?.kind === "agent") {
      const [a] = await tx.select({ id: agents.id }).from(agents).where(eq(agents.id, t.id));
      if (!a) return { error: "Agent not found." };
      agentId = a.id;
    } else if (t?.kind === "sub") {
      const [s] = await tx.select({ id: subagents.id, agentId: subagents.agentId }).from(subagents).where(eq(subagents.id, t.id));
      if (!s) return { error: "Sub-agent not found." };
      agentId = s.agentId;
      subagentId = s.id;
    }
    const [row] = await tx.insert(teachSessions)
      .values({ userId: user.id, clientId: c.id, agentId, subagentId }).returning({ id: teachSessions.id });
    await auditAs(tx, who(user), "teach.start", row!.id);
    return row!.id;
  });
  if (typeof id !== "string") return id;
  redirect(`/teach/${id}`);
}

/** Recipe writer → checker → dry run → placement for the uploaded trace (one AI call). */
export async function writeRecipe(sessionId: string): Promise<TeachActionResult> {
  const id = zId.safeParse(sessionId);
  if (!id.success) return { error: "Invalid request." };
  const user = await requireUser();
  try {
    await writeDraft(user.id, id.data);
  } catch (e) {
    if (e instanceof TeachError) return { error: e.message };
    throw e;
  }
  revalidatePath(`/teach/${id.data}`);
  return {};
}

const zApprove = z.object({
  sessionId: zId,
  target: zTarget,
  baseSkillId: zId.or(z.literal("")),
  subagentName: z.string().trim().max(80, "Sub-agent name is too long.").optional(),
  agentName: z.string().trim().max(60, "Agent name is too long.").optional(),
});

class Refused extends Error {}

const slugify = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "skill";

/** First free slug among `taken` (name, name-2, name-3 …). */
const freeSlug = (name: string, taken: string[]) => {
  const base = slugify(name);
  const set = new Set(taken);
  for (let i = 1; ; i++) if (!set.has(i === 1 ? base : `${base}-${i}`)) return i === 1 ? base : `${base}-${i}`;
};

/** The live (approved) skill of a sub-agent, if any. */
const liveSkillId = async (tx: Tx, subagentId: string) => {
  const [s] = await tx.select({ id: skills.id }).from(skills)
    .where(and(eq(skills.subagentId, subagentId), eq(skills.status, "approved")));
  return s?.id ?? "";
};

/**
 * The user's approval (R8): writes the checked draft as a new skill version, signs it and makes it live.
 * New sub-agent (and agent) when the chosen place has none. The diff the user saw must still be current.
 */
export async function approveTeach(_prev: TeachActionResult, form: FormData): Promise<TeachActionResult> {
  const p = zApprove.safeParse({
    sessionId: form.get("sessionId"), target: form.get("target"), baseSkillId: form.get("baseSkillId") ?? "",
    subagentName: form.get("subagentName") ?? undefined, agentName: form.get("agentName") ?? undefined,
  });
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Invalid request." };
  const { sessionId, baseSkillId } = p.data;
  const target = parseTarget(p.data.target);
  try {
    await withRequestUser(async (tx, user) => {
      const [s] = await tx.select().from(teachSessions).where(eq(teachSessions.id, sessionId)).for("update");
      if (!s) throw new Refused("Teach session not found.");
      if (s.status !== "ready" || !s.draft?.files) throw new Refused("This draft is not ready to approve.");
      const files = s.draft.files;

      let subagentId: string;
      if (target.kind === "sub") {
        const [sub] = await tx.select({ id: subagents.id }).from(subagents).where(eq(subagents.id, target.id));
        if (!sub) throw new Refused("Sub-agent not found.");
        if ((await liveSkillId(tx, sub.id)) !== baseSkillId) throw new Refused("The current version changed. Reload the page to see the new diff.");
        subagentId = sub.id;
      } else {
        if (baseSkillId) throw new Refused("Reload the page to see the diff for this place.");
        let agentId: string;
        if (target.kind === "agent") {
          const [a] = await tx.select({ id: agents.id }).from(agents).where(eq(agents.id, target.id));
          if (!a) throw new Refused("Agent not found.");
          agentId = a.id;
        } else {
          const name = p.data.agentName;
          if (!name) throw new Refused("Enter a name for the new agent.");
          const taken = await tx.select({ slug: agents.slug }).from(agents);
          const [a] = await tx.insert(agents).values({
            userId: user.id, name, slug: freeSlug(name, taken.map((x) => x.slug)), colour: "violet", icon: "bot",
            keywords: subagentKeywords(files.recipe),
          }).returning({ id: agents.id });
          agentId = a!.id;
          await auditAs(tx, who(user), "agent.create", agentId);
        }
        const name = p.data.subagentName || files.recipe.name;
        const taken = await tx.select({ slug: subagents.slug }).from(subagents).where(eq(subagents.agentId, agentId));
        const [sub] = await tx.insert(subagents).values({
          userId: user.id, agentId, name, slug: freeSlug(name, taken.map((x) => x.slug)), keywords: subagentKeywords(files.recipe),
        }).returning({ id: subagents.id });
        subagentId = sub!.id;
        await auditAs(tx, who(user), "subagent.create", subagentId);
      }

      const draft = await writeSkillVersion(tx, {
        userId: user.id, subagentId,
        files: { "recipe.json": files.recipe, "fieldmap.json": files.fieldmap, "gates.json": files.gates },
      });
      const skill = await approveAndSign(tx, { skillId: draft.id, userId: user.id });
      await tx.update(teachSessions).set({ status: "approved", skillId: skill.id, subagentId }).where(eq(teachSessions.id, sessionId));
      await auditAs(tx, who(user), "skill.approve", skill.id, `v${skill.version} · ${skill.contentHash.slice(0, 12)}`);
      await auditAs(tx, who(user), "teach.approve", sessionId);
    });
  } catch (e) {
    if (e instanceof Refused) return { error: e.message };
    if (e instanceof SkillIntegrityError) return { error: "The skill files failed their checks. Write the recipe again." };
    throw e;
  }
  revalidatePath(`/teach/${sessionId}`);
  revalidatePath("/skills");
  return {};
}
