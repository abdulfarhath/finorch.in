/**
 * POST /api/browser/start — run a task in the FINORCH browser (our server's Chrome) instead of the user's own Chrome.
 * Body: the same fields the app sends the extension (`ExtStart`). The live browser pairs itself as a device bound to this
 * run (G6) and starts the run exactly like the extension's worker does; the engine is unchanged (lib/browser/live.ts).
 * A refusal that the user can solve with their own Chrome says so (`offer: "extension"`).
 */
import { z } from "zod";
import { zAgentPalette, zRunMode } from "@orchesh/shared";
import { startLive } from "@/lib/browser/live";
import { sessionUser, withRequestUser } from "@/lib/session";
import { eq, runs } from "@orchesh/db";

const zBody = z.strictObject({
  run_id: z.uuid(),
  mode: zRunMode,
  start_url: z.string().max(500).optional(),
  title: z.string().trim().max(80).optional(),
  who: zAgentPalette.optional(),
});

export async function POST(req: Request) {
  const user = await sessionUser();
  if (!user) return Response.json({ ok: false, error: "not signed in" }, { status: 401 });
  const b = zBody.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ ok: false, error: "bad request" }, { status: 400 });
  // RLS: only the user's own run is visible.
  const own = await withRequestUser(async (tx) => (await tx.select({ id: runs.id }).from(runs).where(eq(runs.id, b.data.run_id))).length === 1);
  if (!own) return Response.json({ ok: false, error: "run not found" }, { status: 404 });
  const r = await startLive(user.id, b.data);
  const status = r.ok ? 200 : /already/.test(r.error ?? "") ? 409 : /not set up/.test(r.error ?? "") ? 503 : 502;
  return Response.json({ ok: r.ok, ...(r.error ? { error: r.error } : {}), ...(r.offerExtension ? { offer: "extension" } : {}) }, { status });
}
