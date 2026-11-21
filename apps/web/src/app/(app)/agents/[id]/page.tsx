import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { GraduationCap } from "lucide-react";
import { z } from "zod";
import { agents, and, asc, eq, inArray, skills, subagents } from "@orchesh/db";
import { RUN_STATUS } from "@/app/(app)/queue/status";
import { Status } from "@/app/(app)/settings/Status";
import { AgentAvatar } from "@/components/AgentAvatar";
import { Button } from "@/components/ui/button";
import { withRequestUser } from "@/lib/session";
import { AUTONOMY, agentLook, fmtDate, lastRuns } from "@/lib/skill-pages";

export const metadata: Metadata = { title: "Agent" };

/** One agent: its sub-agents with live version, autonomy and last run (docs/09 §1). */
export default async function AgentPage({ params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const data = await withRequestUser(async (tx) => {
    const [agent] = await tx.select().from(agents).where(eq(agents.id, id.data));
    if (!agent) return null;
    const subs = await tx.select({ id: subagents.id, name: subagents.name }).from(subagents)
      .where(eq(subagents.agentId, agent.id)).orderBy(asc(subagents.name));
    const ids = subs.map((s) => s.id);
    const live = ids.length
      ? await tx.select({ subagentId: skills.subagentId, version: skills.version, autonomy: skills.autonomyLevel }).from(skills)
        .where(and(inArray(skills.subagentId, ids), eq(skills.status, "approved")))
      : [];
    return { agent, subs, live: new Map(live.map((l) => [l.subagentId, l])), last: await lastRuns(tx, ids) };
  });
  if (!data) notFound();
  const { agent, subs, live, last } = data;

  return (
    <div className="flex flex-col gap-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <AgentAvatar {...agentLook(agent)} size="lg" />
          <div>
            <Link href="/agents" className="text-sm text-text-dim hover:underline">Agents</Link>
            <h1 className="text-xl font-semibold">{agent.name}</h1>
            {agent.keywords.length > 0 && <p className="text-sm text-text-dim">{agent.keywords.join(", ")}</p>}
          </div>
        </div>
        <Button asChild>
          <Link href={`/teach?agent=${agent.id}`}><GraduationCap aria-hidden />Teach a sub-agent</Link>
        </Button>
      </div>

      <section aria-labelledby="subs-heading" className="rounded-xl border bg-surface">
        <h2 id="subs-heading" className="sr-only">Sub-agents</h2>
        {subs.length === 0 ? (
          <div className="flex flex-col items-start gap-2 p-6">
            <p className="text-sm text-text-dim">No sub-agents yet.</p>
            <Link href={`/teach?agent=${agent.id}`} className="text-sm text-purple-light underline underline-offset-2">Teach the first one</Link>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-text-dim">
                <tr className="h-8 border-b">
                  <th scope="col" className="px-3 font-medium">Sub-agent</th>
                  <th scope="col" className="px-3 font-medium">Live version</th>
                  <th scope="col" className="px-3 font-medium">Autonomy</th>
                  <th scope="col" className="px-3 font-medium">Last run</th>
                  <th scope="col" className="px-3 font-medium"><span className="sr-only">Links</span></th>
                </tr>
              </thead>
              <tbody>
                {subs.map((s) => {
                  const l = live.get(s.id);
                  const r = last.get(s.id);
                  return (
                    <tr key={s.id} className="h-9 border-b last:border-b-0 hover:bg-surface-2">
                      <td className="px-3"><Link href={`/skills/${s.id}`} className="font-medium hover:underline">{s.name}</Link></td>
                      <td className="px-3 font-mono">{l ? `v${l.version}` : <span className="font-sans text-text-dim">None</span>}</td>
                      <td className="px-3">{l ? <Status {...AUTONOMY[l.autonomy]} /> : "—"}</td>
                      <td className="px-3">
                        {r ? (
                          <span className="inline-flex flex-wrap items-center gap-2">
                            <Status {...RUN_STATUS[r.status]} />
                            <span className="font-mono text-xs text-text-dim">{fmtDate(r.at)}</span>
                          </span>
                        ) : <span className="text-text-dim">No runs</span>}
                      </td>
                      <td className="px-3">
                        <span className="flex gap-3">
                          <Link href={`/skills/${s.id}`} className="text-purple-light underline underline-offset-2" aria-label={`Open ${s.name}`}>Open</Link>
                          {l && (
                            <Link href={`/skills/${s.id}/change`} className="text-purple-light underline underline-offset-2" aria-label={`Propose a change to ${s.name}`}>
                              Change
                            </Link>
                          )}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
