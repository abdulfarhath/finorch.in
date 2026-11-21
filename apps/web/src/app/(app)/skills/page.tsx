import type { Metadata } from "next";
import Link from "next/link";
import { agents, asc, eq, skills, subagents } from "@orchesh/db";
import { Status } from "@/app/(app)/settings/Status";
import { AgentAvatar } from "@/components/AgentAvatar";
import { withRequestUser } from "@/lib/session";
import { AUTONOMY, agentLook } from "@/lib/skill-pages";

export const metadata: Metadata = { title: "Skills" };

/** Every sub-agent with its live version and autonomy (docs/09 §1). */
export default async function SkillsPage() {
  const { rows, versions } = await withRequestUser(async (tx) => {
    const rows = await tx.select({
      id: subagents.id, name: subagents.name, agentId: agents.id, agentName: agents.name, icon: agents.icon, colour: agents.colour,
    }).from(subagents).innerJoin(agents, eq(agents.id, subagents.agentId)).orderBy(asc(agents.name), asc(subagents.name));
    const versions = await tx.select({ subagentId: skills.subagentId, version: skills.version, status: skills.status, autonomy: skills.autonomyLevel })
      .from(skills);
    return { rows, versions };
  });

  return (
    <div className="flex flex-col gap-6 p-6">
      <h1 className="text-xl font-semibold">Skills</h1>
      <section aria-labelledby="skills-heading" className="rounded-xl border bg-surface">
        <h2 id="skills-heading" className="sr-only">All sub-agents</h2>
        {rows.length === 0 ? (
          <div className="flex flex-col items-start gap-2 p-6">
            <p className="text-sm text-text-dim">No skills yet.</p>
            <Link href="/teach" className="text-sm text-purple-light underline underline-offset-2">Teach your first skill</Link>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-text-dim">
                <tr className="h-8 border-b">
                  <th scope="col" className="px-3 font-medium">Sub-agent</th>
                  <th scope="col" className="px-3 font-medium">Agent</th>
                  <th scope="col" className="px-3 font-medium">Live version</th>
                  <th scope="col" className="px-3 font-medium">Autonomy</th>
                  <th scope="col" className="px-3 font-medium">Versions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const mine = versions.filter((v) => v.subagentId === r.id);
                  const live = mine.find((v) => v.status === "approved");
                  return (
                    <tr key={r.id} className="h-9 border-b last:border-b-0 hover:bg-surface-2">
                      <td className="px-3"><Link href={`/skills/${r.id}`} className="font-medium hover:underline">{r.name}</Link></td>
                      <td className="px-3">
                        <Link href={`/agents/${r.agentId}`} className="inline-flex items-center gap-2 hover:underline">
                          <AgentAvatar {...agentLook(r)} />{r.agentName}
                        </Link>
                      </td>
                      <td className="px-3 font-mono">{live ? `v${live.version}` : <span className="font-sans text-text-dim">None</span>}</td>
                      <td className="px-3">{live ? <Status {...AUTONOMY[live.autonomy]} /> : "—"}</td>
                      <td className="px-3 font-mono">{mine.length}</td>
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
