"use server";

/** Queue server actions (B7.3). Inputs checked with zod; same db helpers and audit rows as POST /api/tasks and /api/runs. */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createRun, createTask, eq, RunError, tasks } from "@orchesh/db";
import { auditAs } from "@/lib/audit";
import { assertConsent, ConsentError } from "@/lib/consent";
import { applyRunMode } from "@/lib/gov";
import { withRequestUser } from "@/lib/session";

export type QueueResult = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean; runId?: string };

const who = (user: { id: string }) => ({ userId: user.id, actor: "user" });

/** Expected refusals → a message for the live region. Anything else is a server error. */
function refusal(e: unknown): QueueResult {
  if (e instanceof RunError || e instanceof ConsentError) return { error: e.message };
  throw e;
}

const zNewTask = z.object({
  clientId: z.uuid("Choose a client."),
  subagentId: z.uuid("Choose a sub-agent."),
  dueAt: z.union([z.literal(""), z.iso.date("Enter a valid date.")]),
});

export async function newTask(_prev: QueueResult, form: FormData): Promise<QueueResult> {
  const p = zNewTask.safeParse({
    clientId: form.get("clientId"), subagentId: form.get("subagentId"), dueAt: form.get("dueAt") ?? "",
  });
  if (!p.success) {
    const fieldErrors: Record<string, string> = {};
    for (const i of p.error.issues) fieldErrors[String(i.path[0])] ??= i.message;
    return { fieldErrors };
  }
  const { clientId, subagentId, dueAt } = p.data;
  try {
    await withRequestUser(async (tx, user) => {
      const t = await createTask(tx, { userId: user.id, clientId, subagentId, dueAt: dueAt ? new Date(dueAt) : null });
      await assertConsent(tx, clientId); // same refusal as POST /api/tasks; the throw rolls the task back
      await auditAs(tx, who(user), "task.create", t.id, `client ${clientId} · subagent ${subagentId}`);
    });
  } catch (e) {
    return refusal(e);
  }
  revalidatePath("/queue");
  return { ok: true };
}

/** Same path as POST /api/runs: consent gate, run on the latest approved skill, gov run mode (R11), audit. */
export async function startRun(taskId: unknown): Promise<QueueResult> {
  const id = z.uuid().safeParse(taskId);
  if (!id.success) return { error: "Task not found." };
  try {
    const runId = await withRequestUser(async (tx, user) => {
      const [task] = await tx.select({ clientId: tasks.clientId }).from(tasks).where(eq(tasks.id, id.data));
      if (!task) throw new RunError("not_found", "Task not found.");
      await assertConsent(tx, task.clientId);
      const created = await createRun(tx, { taskId: id.data });
      const r = { ...created, mode: await applyRunMode(tx, created) };
      await auditAs(tx, who(user), "run.create", r.id, `task ${id.data} · skill ${r.skillId} · ${r.mode}`);
      return r.id;
    });
    revalidatePath("/queue");
    return { runId };
  } catch (e) {
    return refusal(e);
  }
}
