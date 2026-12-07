/** GET /api/browser/token?run=<id> — a 60 s viewer token for a server-browser run of the signed-in user (404: a local run). */
import { z } from "zod";
import { hostConfig } from "@/lib/browser/host-client";
import { serverRuns } from "@/lib/browser/registry";
import { signViewerToken, VIEWER_TOKEN_TTL_MS } from "@/lib/browser/viewer-token";
import { sessionUser } from "@/lib/session";

export async function GET(req: Request) {
  const user = await sessionUser();
  if (!user) return Response.json({ error: "not signed in" }, { status: 401 });
  const run = z.uuid().safeParse(new URL(req.url).searchParams.get("run"));
  const cfg = hostConfig();
  if (!run.success || !cfg || !serverRuns.get(run.data, user.id)) return Response.json({ where: "local" }, { status: 404 });
  return Response.json({ where: "server", token: signViewerToken({ userId: user.id, runId: run.data, secret: cfg.secret }), ttl_ms: VIEWER_TOKEN_TTL_MS }, { headers: { "cache-control": "no-store" } });
}
