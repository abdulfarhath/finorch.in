/**
 * POST /api/runs — start a run of a soldier's latest approved, signed skill (R7, R8), in `sessionId` or the
 * current chat's work session (one active run per session).
 * The run mode follows the government-portal switch (R11, lib/gov.ts): prepare unless the verified skill allows replay.
 */
import { z } from "zod";
import { createRun } from "@orchesh/db";
import { zRunMode } from "@orchesh/shared";
import { auditAs } from "@/lib/audit";
import { applyRunMode } from "@/lib/gov";
import { runSession } from "@/lib/orchestrator-chat";
import { runErrorResponse } from "@/lib/runs";
import { withRequestUser } from "@/lib/session";

const zCreateRun = z.strictObject({ subagentId: z.uuid(), sessionId: z.uuid().optional() });

export async function POST(req: Request) {
  const p = zCreateRun.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: p.error.issues[0]?.message ?? "Invalid run." }, { status: 400 });
  const { subagentId } = p.data;
  try {
    const run = await withRequestUser(async (tx, user) => {
      const session = await runSession(tx, user.id, p.data);
      const created = await createRun(tx, { userId: user.id, sessionId: session.id, mode: zRunMode.enum.prepare, subagentId });
      const r = { ...created, mode: await applyRunMode(tx, created) };
      await auditAs(tx, { userId: user.id, actor: "user" }, "run.create", r.id, `session ${session.id} · subagent ${subagentId} · skill ${r.skillId} · ${r.mode}`);
      return r;
    });
    return Response.json({ run: { id: run.id, status: run.status, mode: run.mode } }, { status: 201 });
  } catch (e) {
    return runErrorResponse(e);
  }
}
