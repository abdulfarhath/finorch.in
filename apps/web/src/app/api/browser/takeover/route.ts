/** POST /api/browser/takeover {runId, on} — [Take over] / [Give back] for a server-browser run (order: lib/browser/takeover.ts). */
import { z } from "zod";
import { hostConfig, httpHostClient } from "@/lib/browser/host-client";
import { liveMode, supervisor } from "@/lib/browser/live";
import { serverRuns } from "@/lib/browser/registry";
import { takeOver } from "@/lib/browser/takeover";
import { auditAs } from "@/lib/audit";
import { sessionUser, withRequestUser } from "@/lib/session";

const zBody = z.strictObject({ runId: z.uuid(), on: z.boolean() });

export async function POST(req: Request) {
  const user = await sessionUser();
  const b = zBody.safeParse(await req.json().catch(() => null));
  const cfg = hostConfig();
  const mode = liveMode();
  if (!user) return Response.json({ error: "not signed in" }, { status: 401 });
  if (!b.success || mode === "off" || (mode === "shared" && !cfg) || !(await serverRuns.isServer(b.data.runId, user.id))) return Response.json({ error: "not a server-browser run" }, { status: 404 });
  const runId = b.data.runId;
  // Per-run browser (D-cloudrun3): over the run's link (D-cloudrun11: relayed when another web process holds it); the shared host: its control port.
  const hostTakeover = mode === "per_run"
    ? async (on: boolean) => (await (await supervisor().port(runId))?.request({ t: "takeover", on }))?.ok === true
    : (on: boolean) => httpHostClient(cfg!).takeover({ userId: user.id, runId, on });
  const who = { userId: user.id, actor: "user" };
  const r = await takeOver(
    {
      hostTakeover,
      audit: (on) => withRequestUser((tx) => auditAs(tx, who, on ? "run.take_over" : "run.give_back", b.data.runId, "server browser")),
    },
    b.data.on,
  );
  return Response.json(r, { status: r.ok ? 200 : 409 });
}
