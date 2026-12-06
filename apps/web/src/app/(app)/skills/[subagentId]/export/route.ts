/**
 * GET /skills/:subagentId/export — the signed (in use) copy of a saved subagent as Chrome DevTools Recorder JSON
 * (SPEC-3 M14 item 9). Read under RLS for the request user; the files are verified like a run would (seal, bytes,
 * hash), so a copy that fails its check is not exported. Names only, never a value (R2, R3): see recorder-json.ts.
 */
import { z } from "zod";
import { eq, subagents } from "@orchesh/db";
import { auditAs } from "@/lib/audit";
import { recipeToRecorder, recorderFileName } from "@/lib/recorder-json";
import { withRequestUser } from "@/lib/session";
import { liveFiles } from "@/lib/skill-pages";
import { subagentStartUrl } from "@/lib/start-url";

const NO_STORE = { "cache-control": "no-store" };
const notFound = () => Response.json({ error: "Not found." }, { status: 404, headers: NO_STORE });

export async function GET(_req: Request, { params }: { params: Promise<{ subagentId: string }> }) {
  const id = z.uuid().safeParse((await params).subagentId);
  if (!id.success) return notFound();

  const out = await withRequestUser(async (tx, user) => {
    const [sub] = await tx.select({ id: subagents.id, name: subagents.name }).from(subagents).where(eq(subagents.id, id.data));
    if (!sub) return null;
    const live = await liveFiles(tx, sub.id);
    if (!live) return null;
    const flow = recipeToRecorder(sub.name, live.files.recipe, await subagentStartUrl(tx, sub.id));
    await auditAs(tx, { userId: user.id, actor: "user" }, "subagent.export", sub.id, `${flow.steps.length} steps`);
    return { flow, name: sub.name };
  });
  if (!out) return notFound();

  return new Response(`${JSON.stringify(out.flow, null, 2)}\n`, {
    headers: {
      ...NO_STORE,
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="${recorderFileName(out.name)}"`,
    },
  });
}
