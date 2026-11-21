"use server";

/** Run page controls (B7.3): Pause / Resume / Stop reuse controlRun; Continue is the chat `continue` action. */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { closeGate, RunError } from "@orchesh/db";
import { auditAs } from "@/lib/audit";
import { controlRun, runStatusChanged, zRunControl } from "@/lib/runs";
import { withRequestUser } from "@/lib/session";

const zInput = z.strictObject({ runId: z.uuid(), action: z.union([zRunControl, z.literal("continue")]) });

export async function runControl(input: unknown): Promise<{ error?: string }> {
  const p = zInput.safeParse(input);
  if (!p.success) return { error: "Invalid action." };
  const { runId, action } = p.data;
  try {
    const run = await withRequestUser(async (tx, user) => {
      const who = { userId: user.id, actor: "user" };
      if (action !== "continue") return controlRun(tx, who, runId, action);
      // R1: the human finished the gate. Close it; the run loop hears the status change and takes a fresh snapshot.
      const r = await closeGate(tx, runId);
      await auditAs(tx, who, "run.continue", r.id, r.status);
      return r;
    });
    runStatusChanged(run.id, run.status);
  } catch (e) {
    if (e instanceof RunError) return { error: e.message };
    throw e;
  }
  revalidatePath(`/runs/${runId}`);
  revalidatePath("/queue");
  return {};
}
