/**
 * GET /api/extension/runs/:runId/sheet — run mode + Prepare + check field sheet (CONTRACT.md, B5.7, R11).
 * Served for every run: the extension refuses every non-WAIT `do` while it cannot learn the mode (A-38).
 * Autofill runs get `{ mode: "autofill", fields: [] }`. Rows are strict and value-free.
 */
import { withUser } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { jsonNoStore, requireDevice } from "@/lib/device";
import { loadRunSheet, zRunId } from "./sheet";

export async function GET(req: Request, { params }: { params: Promise<{ runId: string }> }) {
  const device = await requireDevice(req);
  if (device instanceof Response) return device;
  const id = zRunId.safeParse((await params).runId);
  if (!id.success) return jsonNoStore({ error: "not_found" }, 404);
  let sheet;
  try {
    sheet = await withUser(appDb(), device.userId, (tx) => loadRunSheet(tx, device.userId, id.data));
  } catch {
    // Skill failed verification (or the read failed): no sheet, so the extension stays fail-closed.
    return jsonNoStore({ error: "skill_unverified" }, 409);
  }
  if (!sheet) return jsonNoStore({ error: "not_found" }, 404);
  return jsonNoStore({ mode: sheet.mode, fields: sheet.fields });
}
