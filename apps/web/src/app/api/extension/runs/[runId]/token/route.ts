/**
 * POST /api/extension/runs/:runId/token — per-run JWT for the WebSocket upgrade (CONTRACT.md, docs/11 T3).
 * 401 bad device (requireDevice), 403 wrong origin, 404 no such run for this device's user, 410 run finished.
 * Every non-terminal status (queued, running, waiting_human, paused, ready_to_submit) gets a token, so a paused
 * run keeps its socket and resumes without a new start. 409 is not returned.
 */
import { z } from "zod";
import { and, eq, isTerminal, runs, withUser } from "@orchesh/db";
import { auditAs } from "@/lib/audit";
import { appDb } from "@/lib/db";
import { jsonNoStore, requireDevice } from "@/lib/device";
import { issueRunJwt } from "@/lib/ws/jwt";

const zRunId = z.uuid();

export async function POST(req: Request, { params }: { params: Promise<{ runId: string }> }) {
  const device = await requireDevice(req);
  if (device instanceof Response) return device;
  const id = zRunId.safeParse((await params).runId);
  if (!id.success) return jsonNoStore({ error: "not_found" }, 404);
  const run = await withUser(appDb(), device.userId, async (tx) => {
    const [r] = await tx
      .select({ status: runs.status })
      .from(runs)
      .where(and(eq(runs.id, id.data), eq(runs.userId, device.userId)))
      .limit(1);
    if (r && !isTerminal(r.status)) {
      await auditAs(tx, { userId: device.userId, actor: "extension" }, "run.token.issue", id.data, device.id);
    }
    return r;
  });
  if (!run) return jsonNoStore({ error: "not_found" }, 404);
  if (isTerminal(run.status)) return jsonNoStore({ error: "run_finished" }, 410);
  const jwt = await issueRunJwt({ run_id: id.data, ext_session_id: device.id, user_id: device.userId });
  return jsonNoStore({ jwt });
}
