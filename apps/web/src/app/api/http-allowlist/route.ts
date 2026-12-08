/**
 * #14 M4: the user's allowed list for the workflow HTTP block. GET lists, POST { host } adds, DELETE { host } removes.
 * All under the signed-in user (RLS + the user id). A host is a plain name (http.ts normalizeAllowedHost): an IP address,
 * a path or a bad name is refused with 400. Errors are `{ error }`.
 */
import { z } from "zod";
import { addAllowedHost, listAllowedHosts, removeAllowedHost } from "@/lib/workflows/http";
import { withRequestUser } from "@/lib/session";

const zBody = z.strictObject({ host: z.string().trim().min(1).max(300) });

export async function GET() {
  const hosts = await withRequestUser((tx, user) => listAllowedHosts(tx, user.id));
  return Response.json({ hosts: [...hosts].sort() });
}

export async function POST(req: Request) {
  const body = zBody.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: "A host is needed." }, { status: 400 });
  const r = await withRequestUser((tx, user) => addAllowedHost(tx, user.id, body.data.host));
  return r.ok ? Response.json({ host: r.host }, { status: 201 }) : Response.json({ error: "That is not a website name." }, { status: 400 });
}

export async function DELETE(req: Request) {
  const body = zBody.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: "A host is needed." }, { status: 400 });
  const gone = await withRequestUser((tx, user) => removeAllowedHost(tx, user.id, body.data.host));
  return gone ? Response.json({ ok: true }) : Response.json({ error: "That website is not on the list." }, { status: 404 });
}
