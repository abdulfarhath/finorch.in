"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { AutonomyError, lowerAutonomy, raiseAutonomy } from "@orchesh/db";
import { zAutonomy } from "@orchesh/shared";
import { requireUser, withRequestUser } from "@/lib/session";
import { ChangeError, type FileErrors, type Preview, approveChange, parseCandidate, proposeChange } from "@/lib/skill-change";

const MAX_FILE = 200_000;
const zFile = z.string().max(MAX_FILE, "File is too large.");
const zFiles = z.object({ recipe: zFile, fieldmap: zFile, gates: zFile });
const files = (form: FormData) => ({ recipe: form.get("recipe") ?? "", fieldmap: form.get("fieldmap") ?? "", gates: form.get("gates") ?? "" });

export type ProposeState = { error?: string; errors?: FileErrors; preview?: Preview };

/** Validates the edited files and returns the diff + AI summary. Writes no version. */
export async function proposeAction(_prev: ProposeState, form: FormData): Promise<ProposeState> {
  const user = await requireUser();
  const id = z.uuid().safeParse(form.get("subagentId"));
  const raw = zFiles.safeParse(files(form));
  if (!id.success || !raw.success) return { error: "Invalid request." };
  const parsed = parseCandidate(raw.data);
  if ("errors" in parsed) return { errors: parsed.errors };
  try {
    return { preview: await proposeChange(user.id, id.data, parsed.content) };
  } catch (e) {
    if (e instanceof ChangeError) return { error: e.message };
    throw e;
  }
}

const zApprove = zFiles.extend({ subagentId: z.uuid(), baseSkillId: z.uuid(), hash: z.string().regex(/^[0-9a-f]{64}$/) });

export type ApproveState = { error?: string };

/** "Approve and sign": the user's approval of the previewed files (R8). */
export async function approveAction(_prev: ApproveState, form: FormData): Promise<ApproveState> {
  const p = zApprove.safeParse({ ...files(form), subagentId: form.get("subagentId"), baseSkillId: form.get("baseSkillId"), hash: form.get("hash") });
  if (!p.success) return { error: "Invalid request." };
  const { subagentId, baseSkillId, hash, ...rest } = p.data;
  const user = await requireUser();
  let version: number;
  try {
    ({ version } = await approveChange(user.id, { subagentId, baseSkillId, hash, files: rest }));
  } catch (e) {
    if (e instanceof ChangeError) return { error: e.message };
    throw e;
  }
  revalidatePath("/skills");
  revalidatePath("/agents");
  redirect(`/skills/${subagentId}?diff=${version}#history`);
}

const zAutonomyForm = z.object({ subagentId: z.uuid(), skillId: z.uuid(), to: zAutonomy, dir: z.enum(["raise", "lower"]) });

export type AutonomyState = { error?: string };

/** Raise (one level, when earned) or lower (any lower level). Both audited in packages/db/src/autonomy.ts. No new version (R8). */
export async function autonomyAction(_prev: AutonomyState, form: FormData): Promise<AutonomyState> {
  const p = zAutonomyForm.safeParse({ subagentId: form.get("subagentId"), skillId: form.get("skillId"), to: form.get("to"), dir: form.get("dir") });
  if (!p.success) return { error: "Choose a level." };
  const { skillId, to, dir, subagentId } = p.data;
  try {
    await withRequestUser((tx, user) => (dir === "raise" ? raiseAutonomy : lowerAutonomy)(tx, { skillId, userId: user.id, to }));
  } catch (e) {
    if (e instanceof AutonomyError) return { error: e.code === "not_found" ? "Skill not found." : `Not changed: ${e.message}.` };
    throw e;
  }
  revalidatePath(`/skills/${subagentId}`);
  revalidatePath("/skills");
  revalidatePath("/agents");
  return {};
}
