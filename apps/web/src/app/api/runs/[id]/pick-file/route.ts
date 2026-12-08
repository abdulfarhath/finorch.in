/**
 * POST /api/runs/:id/pick-file { slot: "file.x", file_id } — the owner picks one of their stored files for a run's
 * file slot (feature #8 c). Session-authenticated; the file and the run must be the caller's (RLS). The bytes are copied
 * under the run (pickStoredFile), then a run waiting on that file goes on. Never returns bytes or a blob key.
 */
import { z } from "zod";
import { STORED_FILE_SLOT_RE } from "@orchesh/db";
import { valuesProvided } from "@/lib/engine/api";
import { missingDataSaved } from "@/lib/engine/loop";
import { PickFileError, pickStoredFile, runUndo, type Undo } from "@/lib/file-slots";
import { withRequestUser } from "@/lib/session";
import { bare404, sameOrigin } from "@/lib/stored-file-http";

const zBody = z.object({ slot: z.string().regex(STORED_FILE_SLOT_RE), file_id: z.uuid() }).strict();

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  // L1: a cookie-session POST that changes data: same origin only, and a JSON body (a plain form post is refused).
  if (!sameOrigin(req)) return bare404();
  if (req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return Response.json({ error: "Choose a file for this run." }, { status: 415 });
  const id = z.uuid().safeParse((await params).id);
  const body = zBody.safeParse(await req.json().catch(() => null));
  if (!id.success || !body.success) return Response.json({ error: "Choose a file for this run." }, { status: 400 });
  const undo: Undo = []; // L2: the copied blob is removed when the transaction does not commit
  let out: { id: string; userId: string };
  try {
    out = await withRequestUser(async (tx, user) => {
      const r = await pickStoredFile(tx, user, { runId: id.data, slot: body.data.slot, fileId: body.data.file_id }, undo);
      await valuesProvided(tx, user, { runId: id.data, names: [body.data.slot] });
      return { ...r, userId: user.id };
    });
  } catch (e) {
    await runUndo(undo); // rolled back (or never committed): no orphan blob
    if (e instanceof PickFileError) return Response.json({ error: e.message }, { status: 404 });
    throw e;
  }
  await missingDataSaved(out.userId, id.data); // after the commit: the held run goes on
  return Response.json({ id: out.id });
}
