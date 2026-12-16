/** GET /api/browser/token?run=<id> — a 60 s single-use viewer token for a live-browser run of the signed-in user (404: a local run). */
import { z } from "zod";
import { liveMode } from "@/lib/browser/live";
import { serverRuns } from "@/lib/browser/registry";
import { VIEWER_TOKEN_TTL_MS, viewerTokens } from "@/lib/browser/viewer-token";
import { sessionUser } from "@/lib/session";

export async function GET(req: Request) {
  const user = await sessionUser();
  if (!user) return Response.json({ error: "not signed in" }, { status: 401 });
  const run = z.uuid().safeParse(new URL(req.url).searchParams.get("run"));
  if (!run.success || liveMode() === "off" || !(await serverRuns.isServer(run.data, user.id))) return Response.json({ where: "local" }, { status: 404 });
  return Response.json({ where: "server", token: await viewerTokens.issue(user.id, run.data), ttl_ms: VIEWER_TOKEN_TTL_MS }, { headers: { "cache-control": "no-store" } });
}
