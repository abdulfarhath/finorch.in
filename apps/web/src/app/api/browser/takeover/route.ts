/** POST /api/browser/takeover {runId, on} — [Take over] / [Give back] for a server-browser run (order: lib/browser/takeover.ts). */
import { z } from "zod";
import { hostConfig, httpHostClient } from "@/lib/browser/host-client";
import { serverRuns } from "@/lib/browser/registry";
import { takeOver } from "@/lib/browser/takeover";
import { auditAs } from "@/lib/audit";
import { sessionUser, withRequestUser } from "@/lib/session";

const zBody = z.strictObject({ runId: z.uuid(), on: z.boolean() });

export async function POST(req: Request) {
  const user = await sessionUser();
  const b = zBody.safeParse(await req.json().catch(() => null));
  const cfg = hostConfig();
  if (!user) return Response.json({ error: "not signed in" }, { status: 401 });
  if (!b.success || !cfg || !(await serverRuns.isServer(b.data.runId, user.id))) return Response.json({ error: "not a server-browser run" }, { status: 404 });
  const host = httpHostClient(cfg);
  const who = { userId: user.id, actor: "user" };
  const r = await takeOver(
    {
      hostTakeover: (on) => host.takeover({ userId: user.id, runId: b.data.runId, on }),
      audit: (on) => withRequestUser((tx) => auditAs(tx, who, on ? "run.take_over" : "run.give_back", b.data.runId, "server browser")),
    },
    b.data.on,
  );
  return Response.json(r, { status: r.ok ? 200 : 409 });
}
