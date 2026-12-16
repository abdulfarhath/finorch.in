/**
 * D-cloudrun6: GET /api/browser/where — the user's "Where tasks run" (Settings › Tasks) for the start paths in the browser.
 * POST {where, from: "browser"} — moves the old browser key `finorch.where` into the account ONCE (only while the user has not
 * chosen in Settings; a saved choice is never overwritten by it).
 */
import { z } from "zod";
import { setDefaultWhere, taskSettingsOf } from "@/lib/browser/task-settings";
import { sessionUser, withRequestUser } from "@/lib/session";

const noStore = { "cache-control": "no-store" };

export async function GET() {
  if (!(await sessionUser())) return Response.json({ error: "not signed in" }, { status: 401 });
  const s = await withRequestUser((tx, user) => taskSettingsOf(tx, user.id));
  return Response.json({ defaultWhere: s.defaultWhere, chosen: s.chosen }, { headers: noStore });
}

const zMove = z.strictObject({ where: z.enum(["local", "server"]), from: z.literal("browser") });

export async function POST(req: Request) {
  if (!(await sessionUser())) return Response.json({ error: "not signed in" }, { status: 401 });
  const b = zMove.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: "bad request" }, { status: 400 });
  const r = await withRequestUser(async (tx, user) => {
    const now = await taskSettingsOf(tx, user.id);
    if (now.chosen) return now.defaultWhere;
    await setDefaultWhere(tx, user.id, b.data.where);
    return b.data.where;
  });
  return Response.json({ defaultWhere: r }, { headers: noStore });
}
