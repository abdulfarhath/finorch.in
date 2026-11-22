import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Hand, PenLine } from "lucide-react";
import { z } from "zod";
import { LEGACY_ENUMS } from "@orchesh/shared";
import { UNLOCK_RUNS, agents, canRaise, desc, eq, nextLevel, skills, subagents } from "@orchesh/db";
import { Status } from "@/app/(app)/settings/Status";
import { AgentAvatar } from "@/components/AgentAvatar";
import { SkillDiff } from "@/components/SkillDiff";
import { Button } from "@/components/ui/button";
import { withRequestUser } from "@/lib/session";
import {
  AUTONOMY, VERSION_STATUS, agentLook, expectText, fmtDate, liveFiles, shortHash, versionFiles,
} from "@/lib/skill-pages";
import { AutonomyControl } from "./AutonomyControl";

export const metadata: Metadata = { title: "Skill" };

const TH = "px-3 font-medium";
const TD = "px-3 py-2 align-top";

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 rounded-xl border bg-surface p-4">
      <h2 id={id} className="font-medium">{title}</h2>
      {children}
    </section>
  );
}

/** Sub-agent / Skill page (docs/09 §1): live recipe, binds, gates, autonomy, version history with diffs. */
export default async function SkillPage({
  params,
  searchParams,
}: {
  params: Promise<{ subagentId: string }>;
  searchParams: Promise<{ diff?: string }>;
}) {
  const id = z.uuid().safeParse((await params).subagentId);
  if (!id.success) notFound();
  const wantDiff = z.coerce.number().int().positive().safeParse((await searchParams).diff);

  const data = await withRequestUser(async (tx, user) => {
    const [row] = await tx.select({ sub: subagents, agent: agents }).from(subagents)
      .innerJoin(agents, eq(agents.id, subagents.agentId)).where(eq(subagents.id, id.data));
    if (!row) return null;
    const versions = await tx.select().from(skills).where(eq(skills.subagentId, row.sub.id)).orderBy(desc(skills.version));
    const hasLive = versions.some((v) => v.status === "approved");
    const live = hasLive ? await liveFiles(tx, row.sub.id) : null;
    let diff = null;
    const pick = wantDiff.success ? versions.find((v) => v.version === wantDiff.data) : undefined;
    if (pick) {
      const prev = versions.find((v) => v.version < pick.version) ?? null; // versions are newest first
      diff = {
        pick, prev,
        after: await versionFiles(tx, pick),
        before: prev ? await versionFiles(tx, prev) : null,
      };
    }
    return { ...row, versions, hasLive, live, diff, userId: user.id };
  });
  if (!data) notFound();
  const { sub, agent, versions, hasLive, live, diff, userId } = data;
  const look = agentLook(agent);
  const skill = live?.skill;
  const files = live?.files;

  return (
    <div className="flex max-w-6xl flex-col gap-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <AgentAvatar {...look} />
          <div>
            <Link href={`/agents/${agent.id}`} className="text-sm text-text-dim hover:underline">{agent.name}</Link>
            <h1 className="text-xl font-semibold">{sub.name}</h1>
            {skill && (
              <p className="text-sm text-text-dim">
                Live <span className="font-mono">v{skill.version}</span> · approved {fmtDate(skill.approvedAt)} ·{" "}
                hash <span className="font-mono">{shortHash(skill.contentHash)}</span>
              </p>
            )}
          </div>
        </div>
        {skill && (
          <Button asChild variant="primary">
            <Link href={`/skills/${sub.id}/change`}><PenLine aria-hidden />Propose a change</Link>
          </Button>
        )}
      </div>

      {!hasLive && <p className="text-sm text-text-dim">No live version yet. <Link href={`/teach?agent=${agent.id}`} className="text-purple-light underline underline-offset-2">Teach it</Link></p>}
      {hasLive && !live && (
        <p className="text-sm text-red">The live version failed its integrity check (signature, hash or files). Runs of it are refused.</p>
      )}

      {skill && files && (
        <>
          <Section id="steps" title={`Recipe steps · ${files.recipe.name}`}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-text-dim">
                  <tr className="h-8 border-b">
                    <th scope="col" className={TH}>#</th>
                    <th scope="col" className={TH}>Intent</th>
                    <th scope="col" className={TH}>Action</th>
                    <th scope="col" className={TH}>Role</th>
                    <th scope="col" className={TH}>Label</th>
                    <th scope="col" className={TH}>Bind</th>
                    <th scope="col" className={TH}>Expect</th>
                    <th scope="col" className={TH}>Gate</th>
                  </tr>
                </thead>
                <tbody>
                  {files.recipe.steps.map((s, i) => (
                    <tr key={s.id} className="border-b last:border-b-0">
                      <td className={`${TD} font-mono text-text-dim`}>{i + 1}</td>
                      <td className={TD}>
                        <p>{s.intent}</p>
                        <p className="font-mono text-xs text-text-dim">{s.id} · page {s.page}</p>
                      </td>
                      <td className={`${TD} font-mono`}>{s.op ?? "—"}</td>
                      <td className={TD}>{s.target?.role ?? "—"}</td>
                      <td className={TD}>{s.target ? s.target.label.join(" / ") : "—"}</td>
                      <td className={`${TD} font-mono`}>{s.bind ?? s.file ?? "—"}</td>
                      <td className={TD}>{expectText(s)}</td>
                      <td className={TD}>{s.gate != null ? <Status icon={Hand} word={`You do it: ${s.gate}`} tone="amber" /> : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-sm text-text-dim">Domains: <span className="font-mono">{files.recipe.domains.join(", ")}</span></p>
          </Section>

          <div className="grid gap-6 lg:grid-cols-2">
            <Section id="binds" title="Binds (fieldmap)">
              {Object.keys(files.fieldmap).length === 0 ? <p className="text-sm text-text-dim">No fields.</p> : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-left text-xs text-text-dim">
                      <tr className="h-8 border-b">
                        <th scope="col" className={TH}>Bind</th>
                        <th scope="col" className={TH}>Label</th>
                        <th scope="col" className={TH}>Role</th>
                        <th scope="col" className={TH}>Required</th>
                        <th scope="col" className={TH}>Check</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(files.fieldmap).map(([bind, f]) => (
                        <tr key={bind} className="border-b last:border-b-0">
                          <td className={`${TD} font-mono`}>{bind}</td>
                          <td className={TD}>{f.label}</td>
                          <td className={TD}>{f.role}</td>
                          <td className={TD}>{f.required ? "Yes" : "No"}</td>
                          <td className={`${TD} font-mono`}>{f.validator ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Section>

            <Section id="gates" title="Gates (you do these at every level)">
              {files.gates.length === 0 ? <p className="text-sm text-text-dim">No gates.</p> : (
                <ul className="flex flex-col divide-y rounded-lg border">
                  {files.gates.map((g) => (
                    <li key={`${g.kind}@${g.where.step_id}`} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                      <Status icon={Hand} word={g.kind} tone="amber" />
                      <span className="font-mono text-xs text-text-dim">step {g.where.step_id} · page {g.where.page}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>

          <Section id="autonomy" title="Autonomy">
            {(() => {
              const next = nextLevel(skill.autonomyLevel);
              const rank = LEGACY_ENUMS.autonomy.indexOf(skill.autonomyLevel);
              const ok = canRaise(skill);
              return (
                <>
                  <p className="flex flex-wrap items-center gap-2 text-sm">
                    Now: <Status {...AUTONOMY[skill.autonomyLevel]} />
                    <span className="text-text-dim">
                      · <span className="font-mono">{skill.cleanRunCount}</span> clean {skill.cleanRunCount === 1 ? "run" : "runs"} at this level
                      {next && <> · <span className="font-mono">{UNLOCK_RUNS[next]}</span> needed for {AUTONOMY[next].word}</>}
                    </span>
                  </p>
                  <AutonomyControl
                    subagentId={sub.id}
                    skillId={skill.id}
                    next={next && { value: next, word: AUTONOMY[next].word }}
                    raiseOk={ok}
                    raiseHint={ok ? "Earned. Raise when you are ready." : `Needs ${next ? UNLOCK_RUNS[next] - skill.cleanRunCount : 0} more clean runs.`}
                    lower={LEGACY_ENUMS.autonomy.slice(0, rank).map((l) => ({ value: l, word: AUTONOMY[l].word }))}
                  />
                  <p className="text-xs text-text-dim">A repair or a new page drops it one level. Changing autonomy does not make a new version.</p>
                </>
              );
            })()}
          </Section>
        </>
      )}

      <Section id="history" title="Version history">
        {versions.length === 0 ? <p className="text-sm text-text-dim">No versions yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-text-dim">
                <tr className="h-8 border-b">
                  <th scope="col" className={TH}>Version</th>
                  <th scope="col" className={TH}>Status</th>
                  <th scope="col" className={TH}>Approved at</th>
                  <th scope="col" className={TH}>By</th>
                  <th scope="col" className={TH}>Content hash</th>
                  <th scope="col" className={TH}><span className="sr-only">Diff</span></th>
                </tr>
              </thead>
              <tbody>
                {versions.map((v) => (
                  <tr key={v.id} aria-current={diff?.pick.id === v.id ? "true" : undefined} className="h-9 border-b last:border-b-0 aria-[current=true]:bg-surface-2">
                    <td className="px-3 font-mono">v{v.version}</td>
                    <td className="px-3"><Status {...(VERSION_STATUS[v.status] ?? VERSION_STATUS.draft!)} /></td>
                    <td className="px-3 font-mono">{fmtDate(v.approvedAt)}</td>
                    <td className="px-3">{v.approvedBy ? (v.approvedBy === userId ? "You" : v.approvedBy.slice(0, 8)) : "—"}</td>
                    <td className="px-3 font-mono">{shortHash(v.contentHash)}</td>
                    <td className="px-3">
                      <Link href={`/skills/${sub.id}?diff=${v.version}#diff`} className="text-purple-light underline underline-offset-2"
                        aria-label={`Show diff of v${v.version} against the version before it`}>
                        Diff
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {diff && (
        <Section id="diff" title={`Diff: v${diff.pick.version} against ${diff.prev ? `v${diff.prev.version}` : "nothing (first version)"}`}>
          {!diff.after || (diff.prev && !diff.before)
            ? <p className="text-sm text-red">The stored files of this version failed their integrity check, so no diff is shown.</p>
            : <SkillDiff before={diff.before} after={diff.after} />}
        </Section>
      )}
    </div>
  );
}
