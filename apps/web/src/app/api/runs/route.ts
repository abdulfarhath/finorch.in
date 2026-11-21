/**
 * POST /api/runs — start a run for a task. Blocked without client consent (docs/10) or an approved skill (R7, R8).
 * The run mode follows the government-portal switch (R11, lib/gov.ts): prepare_check unless the verified skill allows autofill.
 */
import { z } from "zod";
import { createRun, eq, tasks } from "@orchesh/db";
import { auditAs } from "@/lib/audit";
import { applyRunMode } from "@/lib/gov";
import { assertConsent } from "@/lib/consent";
import { runErrorResponse } from "@/lib/runs";
import { withRequestUser } from "@/lib/session";

const zCreateRun = z.strictObject({ taskId: z.uuid() });

export async function POST(req: Request) {
  const p = zCreateRun.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: p.error.issues[0]?.message ?? "Invalid run." }, { status: 400 });
  const { taskId } = p.data;
  try {
    const run = await withRequestUser(async (tx, user) => {
      const [task] = await tx.select({ clientId: tasks.clientId }).from(tasks).where(eq(tasks.id, taskId));
      if (!task) return null;
      await assertConsent(tx, task.clientId);
      const created = await createRun(tx, { taskId });
      const r = { ...created, mode: await applyRunMode(tx, created) };
      await auditAs(tx, { userId: user.id, actor: "user" }, "run.create", r.id, `task ${taskId} · skill ${r.skillId} · ${r.mode}`);
      return r;
    });
    if (!run) return Response.json({ error: "Task not found." }, { status: 404 });
    return Response.json({ run: { id: run.id, status: run.status, mode: run.mode, autonomyLevel: run.autonomyLevel } }, { status: 201 });
  } catch (e) {
    return runErrorResponse(e);
  }
}
