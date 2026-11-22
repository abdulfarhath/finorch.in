/**
 * POST /api/site-check — the slow part of the automatic site check (A-88): terms page discovery, fetch and one
 * AI call per new host, each host in its own transaction. The chat calls it after sendMessage returned the hosts
 * (`checking`), so the input stays usable; it is a route, not a server action, because Next runs server actions
 * one at a time and the next message would wait for this one. The hosts are checked again here (zod, cleanHost,
 * gov refusal, rule lookup under a lock): a request naming any host can do no more than the Settings form.
 */
import { z } from "zod";
import { requireUser, withRequestUser } from "@/lib/session";
import { autoCheckSite, cleanHost, MAX_HOSTS } from "@/lib/site-check";

const zBody = z.strictObject({ hosts: z.array(z.string().max(253)).min(1).max(MAX_HOSTS) });

export async function POST(req: Request) {
  await requireUser(); // signed out → /login, before any work
  const p = zBody.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Invalid hosts." }, { status: 400 });
  const hosts = [...new Set(p.data.hosts.map(cleanHost))].filter((h): h is string => h !== null);
  const done = await Promise.allSettled(hosts.map((h) => withRequestUser((tx, user) => autoCheckSite(tx, user, h))));
  for (const r of done) if (r.status === "rejected") console.error("site-check failed", r.reason instanceof Error ? r.reason.message : "error");
  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
