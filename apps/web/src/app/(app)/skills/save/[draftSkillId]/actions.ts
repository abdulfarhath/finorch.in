"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { SkillIntegrityError, eq, skills } from "@orchesh/db";
import { SAVE_SUBAGENT_TERMS as T } from "@orchesh/shared";
import { auditAs } from "@/lib/audit";
import { withRequestUser } from "@/lib/session";
import { saveDraft, SaveRefused, zSave } from "@/lib/save-subagent";

export type SaveState = { error?: string };

class Refused extends Error {}

function readForm(form: FormData) {
  const place = String(form.get("place") ?? "");
  return {
    draftSkillId: form.get("draftSkillId"),
    name: form.get("name"),
    place: place === "new"
      ? { kind: "new", name: form.get("newAgent") ?? "" }
      : { kind: "agent", agentId: place.replace(/^agent:/, "") },
  };
}

/** [save and sign] (R8) on the save page: the same body as the chat card (`lib/save-subagent.ts` `saveDraft`). */
export async function saveSubagent(_prev: SaveState, form: FormData): Promise<SaveState> {
  const raw = readForm(form);
  if (raw.place.kind === "new" && !String(raw.place.name ?? "").trim()) return { error: T.needName };
  const p = zSave.safeParse(raw);
  if (!p.success) return { error: T.invalid };
  let subagentId: string;
  try {
    ({ subagentId } = await withRequestUser((tx, user) => saveDraft(tx, user.id, p.data)));
  } catch (e) {
    if (e instanceof SaveRefused) return { error: e.message };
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
