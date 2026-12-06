/**
 * POST /api/runs — start a run of a soldier's latest approved, signed skill (R7, R8), in `sessionId` or the
 * current chat's work session. CORE2-5: `chatId` = the run's chat (one active run per chat); without it the run has no
 * chat (one active no-chat run per user).
 * The run mode follows the government-portal switch (R11, lib/gov.ts): prepare unless the verified skill allows replay.
 */
import { createRun } from "@orchesh/db";
import { zRunMode } from "@orchesh/shared";
import { auditAs } from "@/lib/audit";
import { applyRunMode } from "@/lib/gov";
import { runSession } from "@/lib/orchestrator-chat";
import { runErrorResponse } from "@/lib/runs";
import { withRequestUser } from "@/lib/session";
import { zCreateRun } from "@/lib/runs-create";

export async function POST(req: Request) {
  const p = zCreateRun.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: p.error.issues[0]?.message ?? "Invalid run." }, { status: 400 });
  const { subagentId } = p.data;
  try {
    const run = await withRequestUser(async (tx, user) => {
      const session = await runSession(tx, user.id, p.data);
      // CORE2-5 phase 2: the run's chat (runs.chat_id; createRun checks that chat's slot and that it is the caller's).
      const created = await createRun(tx, { userId: user.id, sessionId: session.id, chatId: p.data.chatId ?? null, mode: zRunMode.enum.prepare, subagentId });
      const r = { ...created, mode: await applyRunMode(tx, created) };
      await auditAs(tx, { userId: user.id, actor: "user" }, "run.create", r.id, `session ${session.id} · subagent ${subagentId} · skill ${r.skillId} · ${r.mode}`);
      return r;
    });
    return Response.json({ run: { id: run.id, status: run.status, mode: run.mode } }, { status: 201 });
  } catch (e) {
    return runErrorResponse(e);
  }
}
