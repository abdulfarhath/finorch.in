import type { Metadata } from "next";
import Link from "next/link";
import { agents, asc, eq, skills, subagents } from "@orchesh/db";
import { AgentAvatar } from "@/components/AgentAvatar";
import { withRequestUser } from "@/lib/session";
import { agentLook } from "@/lib/skill-pages";

export const metadata: Metadata = { title: "Agents" };

/** Agent tiles: avatar, name, sub-agent count, live versions (docs/09 §1). */
export default async function AgentsPage() {
  const { list, subs, live } = await withRequestUser(async (tx) => {
    const list = await tx.select().from(agents).orderBy(asc(agents.name));
    const subs = await tx.select({ id: subagents.id, agentId: subagents.agentId, name: subagents.name }).from(subagents).orderBy(asc(subagents.name));
    const live = await tx.select({ subagentId: skills.subagentId, version: skills.version }).from(skills).where(eq(skills.status, "approved"));
    return { list, subs, live: new Map(live.map((l) => [l.subagentId, l.version])) };
  });

  return (
    <div className="flex flex-col gap-6 p-6">
      <h1 className="text-xl font-semibold">Agents</h1>
      {list.length === 0 ? (
        <div className="flex flex-col items-start gap-2">
          <p className="text-sm text-text-dim">No agents yet.</p>
          <Link href="/teach" className="text-sm text-purple-light underline underline-offset-2">Teach your first skill</Link>
        </div>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((a) => {
            const mine = subs.filter((s) => s.agentId === a.id);
            const liveN = mine.filter((s) => live.has(s.id)).length;
            return (
              <li key={a.id}>
                <Link
                  href={`/agents/${a.id}`}
                  className="flex h-full gap-4 rounded-xl border bg-surface p-4 hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-purple-bright"
                >
                  <AgentAvatar {...agentLook(a)} size="lg" />
                  <div className="min-w-0">
                    <p className="font-medium">{a.name}</p>
                    <p className="text-sm text-text-dim">
                      {mine.length} {mine.length === 1 ? "sub-agent" : "sub-agents"} · {liveN} live
                    </p>
                    <ul className="mt-1 flex flex-col gap-0.5 text-xs text-text-dim">
                      {mine.slice(0, 4).map((s) => (
                        <li key={s.id} className="truncate">
                          {s.name} <span className="font-mono">{live.has(s.id) ? `v${live.get(s.id)}` : "· no live version"}</span>
                        </li>
                      ))}
                      {mine.length > 4 && <li>and {mine.length - 4} more</li>}
                    </ul>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
