/** POST /api/browser/takeover {runId, on} — [Take over] / [Give back] for a server-browser run (order: lib/browser/takeover.ts). */
import { z } from "zod";
import { hostConfig, httpHostClient } from "@/lib/browser/host-client";
import { serverRuns } from "@/lib/browser/registry";
import { takeOver } from "@/lib/browser/takeover";
import { resumeRun, takeOverRun } from "@/lib/run-controls";
import { sessionUser, withRequestUser } from "@/lib/session";

const zBody = z.strictObject({ runId: z.uuid(), on: z.boolean() });

export async function POST(req: Request) {
  const user = await sessionUser();
  const b = zBody.safeParse(await req.json().catch(() => null));
  const cfg = hostConfig();
  if (!user) return Response.json({ error: "not signed in" }, { status: 401 });
  if (!b.success || !cfg || !serverRuns.get(b.data.runId, user.id)) return Response.json({ error: "not a server-browser run" }, { status: 404 });
  const host = httpHostClient(cfg);
  const who = { userId: user.id, actor: "user" };
  const r = await takeOver(
    {
      pauseAgent: () => withRequestUser((tx) => takeOverRun(tx, who, b.data.runId)).then(() => undefined),
      resumeAgent: () => withRequestUser((tx) => resumeRun(tx, who, b.data.runId)).then(() => undefined),
      hostInput: (on) => host.takeover({ userId: user.id, on }),
    },
    b.data.on,
  );
  return Response.json(r, { status: r.ok ? 200 : 409 });
}
