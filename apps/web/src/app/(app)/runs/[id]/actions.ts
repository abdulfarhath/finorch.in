"use server";

/**
 * Run page actions (FX5.8, FX6.2). One zod-checked entry point. Stop and continue reuse the existing run functions
 * (controlRun, closeGate); field review confirm reuses approveReview for a soldier's run; pause, resume, take over,
 * retry and the training confirm go through the adapter lib/run-controls.ts.
 */
import { SKILL_MSG_TERMS } from "@orchesh/shared";
import { revalidate as revalidatePath } from "@/lib/revalidate";
import { z } from "zod";
import { RunError, SkillIntegrityError } from "@orchesh/db";
import { confirmTrainingReview, type ControlledRun, pauseRun, resumeRun, retryRun, takeOverRun } from "@/lib/run-controls";
import { loadRunView } from "@/lib/run-view";
import { controlRun, runStatusChanged } from "@/lib/runs";
import { withRequestUser } from "@/lib/session";
import { approveReview } from "./review/actions";
import { runControlEvent } from "../../chat/actions";

const zAction = z.enum(["pause", "resume", "take_over", "stop", "continue", "confirm", "retry"]);
export type RunPageAction = z.infer<typeof zAction>;
const zInput = z.strictObject({ runId: z.uuid(), action: zAction });

type RunActionResult = { error?: string; runId?: string };

/** D-rev22 (4): the run page's "I did it" for a run that is not the open task of its chat. */
const RUN_NOT_CURRENT = "This run is not the open task of its chat. Open its chat to go on.";

export async function runPageAction(input: unknown): Promise<RunActionResult> {
  const p = zInput.safeParse(input);
  if (!p.success) return { error: "That action is not valid." };
  const { runId, action } = p.data;
  try {
    // CORE2-2 phase 2: a run that is its chat's current run goes through the one controller (same path as the chat).
    // D-rev24 (3): a skill run's confirm too (the controller's approve at wait:review checks the state first).
    const asIntent = { pause: "pause", resume: "resume", stop: "stop", continue: "confirm_done", confirm: "approve", take_over: "take_over" } as const;
    if (action in asIntent) {
      const c = await runControlEvent({ runId, intent: asIntent[action as keyof typeof asIntent] });
      if (!c.notCurrent) {
        revalidatePath(`/runs/${runId}`);
        return c.error ? { error: c.error } : {};
      }
    }
    if (action === "confirm") {
      // Not its chat's current run (or not at the review): a skill run keeps approveReview (its own status check).
      const skillRun = await withRequestUser(async (tx) => {
        const view = await loadRunView(tx, runId);
        return !!view.subagent;
      });
      if (skillRun) {
        const r = await approveReview({ runId });
        if (r.error) return r;
        revalidatePath(`/runs/${runId}`);
        return {};
      }
    }
    const out = await withRequestUser<{ run?: ControlledRun; next?: string }>(async (tx, user) => {
      const who = { userId: user.id, actor: "user" };
      switch (action) {
        case "pause": return { run: await pauseRun(tx, who, runId) };
        case "resume": return { run: await resumeRun(tx, who, runId) };
        case "take_over": return { run: await takeOverRun(tx, who, runId) };
        case "stop": return { run: await controlRun(tx, who, runId, "stop") };
        case "retry": return { next: (await retryRun(tx, who, runId)).runId };
        case "continue":
          // D-rev22 (4): "I did it" is a controller event of the run's chat (above); a run that is not its chat's task
          // now is never closed from here (a closed SUBMIT wait is not a send; the chat's state decides).
          throw new RunError("conflict", RUN_NOT_CURRENT);
        case "confirm": {
          const view = await loadRunView(tx, runId);
          if (!view.review || view.review.blocking > 0) throw new RunError("conflict", "Fix the missing or failing values in the session first.");
          return { run: await confirmTrainingReview(tx, who, runId) };
        }
      }
    });
    if (out.run) runStatusChanged(out.run.id, out.run.status); // after commit
    revalidatePath(`/runs/${runId}`);
    return out.next ? { runId: out.next } : {};
  } catch (e) {
    if (e instanceof RunError) return { error: e.message };
    if (e instanceof SkillIntegrityError) return { error: SKILL_MSG_TERMS.integrityFailed };
    throw e;
  }
}
