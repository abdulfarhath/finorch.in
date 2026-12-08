/**
 * POST /api/browser/start — run a task in the FINORCH browser (our server's Chrome) instead of the user's own Chrome.
 * Body: the same fields the app sends the extension (`ExtStart`). The browser-host pairs itself as a device and starts the
 * run exactly like the extension's worker does; the engine is unchanged.
 */
import { z } from "zod";
import { zAgentPalette, zRunMode } from "@orchesh/shared";
import { autoPairCode } from "@/app/(app)/settings/actions";
import { startRefusal } from "@/lib/browser/guards";
import { hostConfig, httpHostClient } from "@/lib/browser/host-client";
import { serverRuns } from "@/lib/browser/registry";
import { sessionUser, withRequestUser } from "@/lib/session";
import { hasSocket } from "@/lib/ws/gateway";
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
  const cfg = hostConfig();
  if (!b.success) return Response.json({ ok: false, error: "bad request" }, { status: 400 });
  if (!cfg) return Response.json({ ok: false, error: "The FINORCH browser is not set up on this server." }, { status: 503 });
  // RLS: only the user's own run is visible.
  const own = await withRequestUser(async (tx) => (await tx.select({ id: runs.id }).from(runs).where(eq(runs.id, b.data.run_id))).length === 1);
  if (!own) return Response.json({ ok: false, error: "run not found" }, { status: 404 });
  // One device per run: refuse when the run is already in the server browser or a device (the user's extension) holds its socket.
  const refused = startRefusal({ hasSocket: hasSocket(b.data.run_id), isServerRun: !!serverRuns.get(b.data.run_id, user.id) });
  if (refused) return Response.json({ ok: false, error: refused }, { status: 409 });
  const host = httpHostClient(cfg);
  const start = { t: "start", ...b.data };
  try {
    let r = await host.start({ userId: user.id, start });
    if (!r.ok && r.error === "not_paired") {
      // First run of this browser session: one pairing code (rate-limited) for this user, handed to the host only.
      const made = await autoPairCode();
      if ("error" in made) return Response.json({ ok: false, error: made.error }, { status: 429 });
      r = await host.start({ userId: user.id, start, pairCode: made.code });
    }
    if (r.ok) serverRuns.set(b.data.run_id, user.id);
    return Response.json(r, { status: r.ok ? 200 : 502 });
  } catch {
    return Response.json({ ok: false, error: "The FINORCH browser is not available right now." }, { status: 503 });
  }
}
