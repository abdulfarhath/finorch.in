/**
 * POST /api/extension/teach/:sessionId/trace — the value-blind demonstration trace (CONTRACT.md "Teach recorder").
 * Validated with `zTrace`; stored once in the BlobStore (eval_data retention, docs/11) and the session moves to
 * `uploaded`. The recipe is written afterwards from the Teach page, so this answers well inside the
 * extension's 30 s upload timeout.
 */
import { z } from "zod";
import { and, eq, teachSessions, withUser } from "@orchesh/db";
import { zTrace } from "@orchesh/shared";
import { blobStoreFromEnv } from "@orchesh/vault";
import { auditAs } from "@/lib/audit";
import { appDb } from "@/lib/db";
import { jsonNoStore, requireDevice } from "@/lib/device";
import { traceBlobKey } from "@/lib/teach";

const zId = z.uuid();
/** 5000 events with snapshots; well above a real demo, small enough to parse in memory. */
const TRACE_MAX_BYTES = 32 * 1024 * 1024;

export async function POST(req: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const device = await requireDevice(req);
  if (device instanceof Response) return device;
  const id = zId.safeParse((await params).sessionId);
  if (!id.success) return jsonNoStore({ error: "not_found" }, 404);
  if (Number(req.headers.get("content-length") ?? 0) > TRACE_MAX_BYTES) return jsonNoStore({ error: "too_large" }, 413);
  const text = await req.text();
  if (text.length > TRACE_MAX_BYTES) return jsonNoStore({ error: "too_large" }, 413);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return jsonNoStore({ error: "bad_request" }, 400);
  }
  const trace = zTrace.safeParse(json);
  if (!trace.success) return jsonNoStore({ error: "bad_request" }, 400);

  const userId = device.userId;
  const result = await withUser(appDb(), userId, async (tx) => {
    const [s] = await tx.select({ status: teachSessions.status }).from(teachSessions)
      .where(and(eq(teachSessions.id, id.data), eq(teachSessions.userId, userId))).for("update");
    if (!s) return 404 as const;
    if (s.status !== "recording") return 409 as const; // sent once; a second upload is refused
    const key = traceBlobKey(userId, id.data);
    // shortcut: blob is written before the commit; a failed commit leaves an orphan trace blob (same key on retry) — upgrade: job deletes u/*/teach/<id>/ blobs with no uploaded session
    // Canonical bytes of the parsed trace: only schema keys are stored.
    await blobStoreFromEnv().put(key, Buffer.from(JSON.stringify(trace.data)), "application/json");
    await tx.update(teachSessions).set({ status: "uploaded", traceKey: key }).where(eq(teachSessions.id, id.data));
    await auditAs(tx, { userId, actor: "extension" }, "teach.trace", id.data, `${trace.data.events.length} events`);
    return 202 as const;
  });
  if (result === 404) return jsonNoStore({ error: "not_found" }, 404);
  if (result === 409) return jsonNoStore({ error: "not_recording" }, 409);
  return jsonNoStore({ ok: true }, 202);
}
