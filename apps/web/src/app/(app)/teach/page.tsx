import type { Metadata } from "next";
import Link from "next/link";
import { agents, asc, clients, desc, eq, subagents, teachSessions } from "@orchesh/db";
import { Status } from "@/app/(app)/settings/Status";
import { withRequestUser } from "@/lib/session";
import { StartForm } from "./StartForm";
import { TEACH_STATUS } from "./status";

export const metadata: Metadata = { title: "Teach" };

const fmt = (d: Date) => d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

/** Teach by demonstration (docs/05): pick the client and, optionally, where the skill goes. `?agent=<id>` preselects. */
export default async function TeachPage({ searchParams }: { searchParams: Promise<{ agent?: string }> }) {
  const { agent } = await searchParams;
  const data = await withRequestUser(async (tx) => {
    const cs = await tx.select({ id: clients.id, name: clients.displayName }).from(clients)
      .where(eq(clients.restricted, false)).orderBy(asc(clients.displayName));
    const as = await tx.select({ id: agents.id, name: agents.name }).from(agents).orderBy(asc(agents.name));
    const subs = await tx.select({ id: subagents.id, agentId: subagents.agentId, name: subagents.name }).from(subagents).orderBy(asc(subagents.name));
    const recent = await tx.select({
      id: teachSessions.id, status: teachSessions.status, createdAt: teachSessions.createdAt, client: clients.displayName,
    }).from(teachSessions).innerJoin(clients, eq(clients.id, teachSessions.clientId))
      .orderBy(desc(teachSessions.createdAt)).limit(10);
    return { cs, as, subs, recent };
  });
  const targets = data.as.map((a) => ({
    group: a.name,
    options: [
      { value: `agent:${a.id}`, label: `New sub-agent under ${a.name}` },
      ...data.subs.filter((s) => s.agentId === a.id).map((s) => ({ value: `sub:${s.id}`, label: `New version of ${s.name}` })),
    ],
  }));
  const defaultTarget = data.as.some((a) => a.id === agent) ? `agent:${agent}` : "";

  return (
    <div className="flex flex-col gap-6 p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">Teach a sub-agent</h1>
        <p className="text-sm text-text-dim">Do the task once in the portal. Orchesh writes a recipe, checks it, dry-runs it, and you approve it.</p>
      </div>

      <section aria-labelledby="start-heading" className="max-w-xl rounded-xl border bg-surface p-4">
        <h2 id="start-heading" className="mb-3 font-medium">New Teach session</h2>
        {data.cs.length === 0 ? (
          <p className="text-sm text-text-dim">
            Add a client first. <Link href="/clients" className="text-purple-light underline underline-offset-2">Open clients</Link>
          </p>
        ) : (
          <StartForm clients={data.cs} targets={targets} defaultTarget={defaultTarget} />
        )}
      </section>

      <section aria-labelledby="recent-heading" className="rounded-xl border bg-surface">
        <h2 id="recent-heading" className="px-4 pt-4 font-medium">Recent sessions</h2>
        {data.recent.length === 0 ? (
          <p className="p-4 text-sm text-text-dim">No Teach sessions yet.</p>
        ) : (
          <ul className="mt-2 flex flex-col">
            {data.recent.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2">
                <Link href={`/teach/${r.id}`} className="text-sm font-medium hover:underline">
                  {r.client} · {fmt(r.createdAt)}
                </Link>
                <Status {...(TEACH_STATUS[r.status] ?? TEACH_STATUS.failed)} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
