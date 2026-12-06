/**
 * GET /api/extension/teach/:sessionId/binds — salt + bind hashes for the recorder's local bind match
 * (CONTRACT.md "Teach recorder", A-38). Only for a recording session of this device's account. Values are
 * never decrypted here: the hashes were taken when each value was written (FX1.3). One audit row with the session id
 * only. `no-store`.
 */
import { z } from "zod";
import { and, eq, teachSessions, withUser } from "@orchesh/db";
import { auditAs } from "@/lib/audit";
import { appDb } from "@/lib/db";
import { jsonNoStore, requireDevice } from "@/lib/device";
import { teachBinds } from "@/lib/teach";

const zId = z.uuid();

export async function GET(req: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const device = await requireDevice(req);
  if (device instanceof Response) return device;
  const id = zId.safeParse((await params).sessionId);
  if (!id.success) return jsonNoStore({ error: "not_found" }, 404);
  const userId = device.userId;
  try {
    const body = await withUser(appDb(), userId, async (tx) => {
      const [s] = await tx.select({ status: teachSessions.status, sessionId: teachSessions.sessionId }).from(teachSessions)
        .where(and(eq(teachSessions.id, id.data), eq(teachSessions.userId, userId)));
      if (!s || s.status !== "recording") return null;
      const out = await teachBinds(tx, userId, s.sessionId);
      await auditAs(tx, { userId, actor: "extension" }, "teach.binds", id.data, `${out.binds.length} binds`);
      return out;
    });
    if (!body) return jsonNoStore({ error: "not_found" }, 404);
    return jsonNoStore(body);
  } catch {
    // DB failure: no detail (never echo a value). The extension answers `failed`.
    return jsonNoStore({ error: "unavailable" }, 409);
  }
}
