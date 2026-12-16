/**
 * GET /api/browser/token?run=<id> — a 60 s single-use viewer token for a live-browser run of the signed-in user (404: a local run).
 * Per-run browsers (D-cloudrun3): `state` says whether the browser is still coming up (no token yet), up (a token), or stopped
 * (`end`: why, from runs.browser_end, so the page can say it and offer the user's own Chrome when it never started).
 */
import { z } from "zod";
import { eq, runs } from "@orchesh/db";
import { liveMode, supervisor } from "@/lib/browser/live";
import { serverRuns } from "@/lib/browser/registry";
import { VIEWER_TOKEN_TTL_MS, viewerTokens } from "@/lib/browser/viewer-token";
import { sessionUser, withRequestUser } from "@/lib/session";

const noStore = { "cache-control": "no-store" };

export async function GET(req: Request) {
  const user = await sessionUser();
  if (!user) return Response.json({ error: "not signed in" }, { status: 401 });
  const run = z.uuid().safeParse(new URL(req.url).searchParams.get("run"));
  const mode = liveMode();
  if (!run.success || mode === "off" || !(await serverRuns.isServer(run.data, user.id))) return Response.json({ where: "local" }, { status: 404 });
  if (mode === "per_run") {
    const state = await supervisor().liveState(run.data); // D-cloudrun11: across web processes (the task row)
    if (state === "starting") return Response.json({ where: "server", state }, { headers: noStore });
    if (state === null) {
      const end = await withRequestUser(async (tx) => (await tx.select({ e: runs.browserEnd }).from(runs).where(eq(runs.id, run.data)))[0]?.e ?? null);
      return Response.json({ where: "server", state: "stopped", ...(end ? { end } : {}) }, { headers: noStore });
    }
  }
  return Response.json({ where: "server", state: "live", token: await viewerTokens.issue(user.id, run.data), ttl_ms: VIEWER_TOKEN_TTL_MS }, { headers: noStore });
}
