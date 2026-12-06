/**
 * CORE2-2 phase 2: POST /api/runs/:id/{pause,resume,stop} as controller events. A run that is its chat's current run
 * goes through the one controller (the chat's path, one reply in the chat); any other run keeps userRunControl.
 */
import { eq } from "drizzle-orm";
import { z } from "zod";
import { runs } from "@orchesh/db";
import { runControlEvent } from "@/app/(app)/chat/actions";
import { userRunControl } from "@/lib/runs";
import { withRequestUser } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };

export const controlledRunControl = (action: "pause" | "resume" | "stop") => async (req: Request, ctx: Ctx) => {
  const id = z.uuid().safeParse((await ctx.params).id);
  if (id.success) {
    const c = await runControlEvent({ runId: id.data, intent: action });
    if (!c.notCurrent) {
      if (c.error) return Response.json({ error: c.error }, { status: 409 });
      const [r] = await withRequestUser((tx) => tx.select({ status: runs.status }).from(runs).where(eq(runs.id, id.data)).limit(1));
      return Response.json({ status: r?.status ?? null });
    }
  }
  return userRunControl(action)(req, ctx);
};
