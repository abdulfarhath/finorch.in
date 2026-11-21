"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { eq, RunError, runs, SkillIntegrityError } from "@orchesh/db";
import { zBindName, zRunStatus } from "@orchesh/shared";
import { auditAs } from "@/lib/audit";
import { assertConsent, ConsentError } from "@/lib/consent";
import { loadReview, revealReviewValue, ReviewError } from "@/lib/review";
import { controlRun, runStatusChanged } from "@/lib/runs";
import { withRequestUser } from "@/lib/session";

const who = (user: { id: string }) => ({ userId: user.id, actor: "user" });

/** Expected refusals become a message; anything else is a server error. */
async function guard<T>(fn: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ReviewError || e instanceof RunError || e instanceof ConsentError) return { error: e.message };
    if (e instanceof SkillIntegrityError) return { error: "This skill version failed its integrity check." };
    throw e;
  }
}

const zReveal = z.strictObject({ runId: z.uuid(), bind: zBindName.max(120) });

/** Decrypts one field of this run's review and audits `run.review.reveal` (bind name only, never the value). */
export async function revealReviewField(input: z.input<typeof zReveal>): Promise<{ value?: string; error?: string }> {
  const p = zReveal.safeParse(input);
  if (!p.success) return { error: "Invalid request." };
  const { runId, bind } = p.data;
  return guard(() =>
    withRequestUser(async (tx, user) => {
      const value = await revealReviewValue(tx, runId, bind);
      await auditAs(tx, who(user), "run.review.reveal", runId, bind);
      return { value };
    }),
  );
}

const zApprove = z.strictObject({ runId: z.uuid() });

/**
 * "Approve and hand over for submit": a ready_to_submit run with no failing check resumes; the loop then opens
 * the SUBMIT gate and the human submits on the portal (R1 — the app never submits).
 */
export async function approveReview(input: z.input<typeof zApprove>): Promise<{ error?: string }> {
  const p = zApprove.safeParse(input);
  if (!p.success) return { error: "Invalid request." };
  const { runId } = p.data;
  const r = await guard(() =>
    withRequestUser(async (tx, user) => {
      // Lock first so the status check and the resume see the same row.
      const [locked] = await tx.select({ status: runs.status }).from(runs).where(eq(runs.id, runId)).for("update");
      if (!locked) throw new ReviewError("Run not found.");
      if (locked.status !== zRunStatus.enum.ready_to_submit) {
        throw new ReviewError(`This run is ${locked.status.replaceAll("_", " ")}, not ready to submit.`);
      }
      const review = await loadReview(tx, runId);
      if (review.summary.failing > 0) throw new ReviewError("Fix the failing checks in the client profile first.");
      await assertConsent(tx, review.clientId);
      await auditAs(tx, who(user), "run.review.approve", runId, `${review.summary.filled}/${review.summary.total} filled`);
      const run = await controlRun(tx, who(user), runId, "resume");
      return { id: run.id, status: run.status };
    }),
  );
  if ("error" in r) return r;
  runStatusChanged(r.id, r.status); // after commit: the loop resumes and opens the SUBMIT gate
  revalidatePath(`/runs/${runId}/review`);
  return {};
}
