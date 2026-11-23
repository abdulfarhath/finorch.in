/**
 * POST /api/extension/runs/:runId/trace — the `demo` run's value-blind recording (CONTRACT.md §2, §9), sent once at
 * stop. Body `{ events }` = zTrace. Only a non-terminal demo run of this device's account; a second upload is 409.
 * The trace is stored in the BlobStore and the answer (202) goes out at once; the draft is written afterwards
 * (engine/demo.ts: recipe writer + lenient binding + draft skill + save_subagent card), well inside the extension's
 * 30 s upload timeout. Replaces the teach-session keyed route for v3 runs (that one stays for the old Teach page).
 */
import { z } from "zod";
import { and, eq, isTerminal, runs, withUser } from "@orchesh/db";
import { zTrace } from "@orchesh/shared";
import { blobStoreFromEnv } from "@orchesh/vault";
import { auditAs } from "@/lib/audit";
import { appDb } from "@/lib/db";
import { jsonNoStore, requireDevice } from "@/lib/device";
import { appendRunCard, runErrorCard as errorCard } from "@/lib/engine/replay-cards";
import { demoToDraft } from "@/lib/engine/demo";

const zId = z.uuid();
const TRACE_MAX_BYTES = 32 * 1024 * 1024;

export async function POST(req: Request, { params }: { params: Promise<{ runId: string }> }) {
  const device = await requireDevice(req);
  if (device instanceof Response) return device;
  const id = zId.safeParse((await params).runId);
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
  const runId = id.data;
  const result = await withUser(appDb(), userId, async (tx) => {
    const [r] = await tx.select({ status: runs.status, mode: runs.mode, ls: runs.loopState, sessionId: runs.sessionId }).from(runs)
      .where(and(eq(runs.id, runId), eq(runs.userId, userId))).for("update");
    if (!r || r.mode !== "demo") return 404 as const;
    if (isTerminal(r.status)) return 410 as const;
    const tr = r.ls.training;
    if (tr && (tr.phase === "finishing" || tr.phase === "done")) return 409 as const; // sent once
    const key = `u/${userId}/runs/${runId}/trace.json`;
    // Canonical bytes of the parsed trace (only schema keys). A failed commit leaves an orphan blob (A-58 sweeps it).
    await blobStoreFromEnv().put(key, Buffer.from(JSON.stringify(trace.data)), "application/json");
    const training = tr ? { ...tr, phase: "finishing" as const } : undefined;
    await tx.update(runs).set({ loopState: { ...r.ls, ...(training ? { training } : {}) } }).where(eq(runs.id, runId));
    await auditAs(tx, { userId, actor: "extension" }, "run.trace", runId, `${trace.data.events.length} events`);
    return r.sessionId;
  });
  if (result === 404) return jsonNoStore({ error: "not_found" }, 404);
  if (result === 410) return jsonNoStore({ error: "run_finished" }, 410);
  if (result === 409) return jsonNoStore({ error: "already_uploaded" }, 409);
  const sessionId = result;
  void demoToDraft(userId, runId, trace.data).catch(async (e: unknown) => {
    console.error(`demo: draft failed for run ${runId}:`, e instanceof Error ? e.name : "error");
    await withUser(appDb(), userId, (tx) => appendRunCard(tx, userId, sessionId, errorCard(runId, "The recording could not be turned into a soldier draft. Record again.", "UNKNOWN", true))).catch(() => {});
  });
  return jsonNoStore({ ok: true }, 202);
}
