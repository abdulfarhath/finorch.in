import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { TriangleAlert } from "lucide-react";
import { z } from "zod";
import { agents, and, asc, clients, eq, loadVerifiedSkill, skills, subagents, teachSessions } from "@orchesh/db";
import { Status } from "@/app/(app)/settings/Status";
import { SkillDiff, type SkillFilesView } from "@/components/SkillDiff";
import { Button } from "@/components/ui/button";
import { withRequestUser } from "@/lib/session";
import { extensionId } from "@/lib/teach";
import { DRY_RUN, TEACH_STATUS } from "../status";
import { parseTarget, zTarget } from "../target";
import { ApproveForm } from "./ApproveForm";
import { Recorder } from "./Recorder";

export const metadata: Metadata = { title: "Teach session" };

const SELECT = "h-9 rounded-lg border border-border-strong bg-bg px-2 text-sm";
/** Matches writeDraft's stale window: a `drafting` row this old may be written again. */
const DRAFTING_STALE_MS = 5 * 60_000;

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 rounded-xl border bg-surface p-4">
      <h2 id={id} className="font-medium">{title}</h2>
      {children}
    </section>
  );
}

function Notes({ items, tone }: { items: string[]; tone: "red" | "amber" }) {
  return (
    <ul className="flex flex-col gap-1">
      {items.map((t, i) => (
        <li key={i} className={tone === "red" ? "flex gap-1.5 text-sm text-red" : "flex gap-1.5 text-sm"}>
          <TriangleAlert aria-hidden className={tone === "red" ? "mt-0.5 size-4 shrink-0" : "mt-0.5 size-4 shrink-0 text-amber"} />
          <span className="break-words">{t}</span>
        </li>
      ))}
    </ul>
  );
}

/** One Teach session: record → recipe → checker → dry run → diff → placement → approve (docs/05). */
export default async function TeachSessionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ target?: string }>;
}) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const wanted = zTarget.safeParse((await searchParams).target);

  const data = await withRequestUser(async (tx) => {
    const [s] = await tx.select({ session: teachSessions, client: clients.displayName }).from(teachSessions)
      .innerJoin(clients, eq(clients.id, teachSessions.clientId)).where(eq(teachSessions.id, id.data));
    if (!s) return null;
    const as = await tx.select({ id: agents.id, name: agents.name }).from(agents).orderBy(asc(agents.name));
    const subs = await tx.select({ id: subagents.id, agentId: subagents.agentId, name: subagents.name }).from(subagents).orderBy(asc(subagents.name));
    const session = s.session;
    const draft = session.draft;

    // Placement: URL choice, else the session's target, else the suggestion, else a new agent.
    const fallback = session.subagentId ? `sub:${session.subagentId}`
      : session.agentId ? `agent:${session.agentId}`
      : draft?.placement?.agentId ? `agent:${draft.placement.agentId}` : as[0] ? `agent:${as[0].id}` : "new";
    let target = wanted.success ? wanted.data : fallback;
    const t = parseTarget(target);
    if ((t.kind === "sub" && !subs.some((x) => x.id === t.id)) || (t.kind === "agent" && !as.some((x) => x.id === t.id))) target = "new";

    // Diff base: the live version of the chosen sub-agent.
    let base: SkillFilesView | null = null;
    let baseSkillId = "";
    let baseError = false;
    const tt = parseTarget(target);
    if (session.status === "ready" && tt.kind === "sub") {
      const [live] = await tx.select({ id: skills.id }).from(skills)
        .where(and(eq(skills.subagentId, tt.id), eq(skills.status, "approved")));
      if (live) {
        baseSkillId = live.id;
        const v = await loadVerifiedSkill(tx, live.id).catch(() => null);
        if (v) base = { recipe: v.recipe, fieldmap: v.fieldmap, gates: v.gates };
        else baseError = true;
      }
    }
    let approved: { version: number; subagent: string } | null = null;
    if (session.status === "approved" && session.skillId) {
      const [k] = await tx.select({ version: skills.version, subagent: subagents.name }).from(skills)
        .innerJoin(subagents, eq(subagents.id, skills.subagentId)).where(eq(skills.id, session.skillId));
      approved = k ?? null;
    }
    return { session, client: s.client, as, subs, target, base, baseSkillId, baseError, approved };
  });
  if (!data) notFound();

  const { session, client, as, subs, target, base, baseSkillId, baseError, approved } = data;
  const draft = session.draft;
  const status = session.status;
  const stale = status === "drafting" && Date.now() - session.updatedAt.getTime() > DRAFTING_STALE_MS;
  const files = status === "ready" ? draft?.files : undefined;
  const suggested = draft?.placement?.agentId ?? null;
  const agentName = (aid: string | null) => as.find((a) => a.id === aid)?.name;
  const fails = draft?.dryRun.filter((d) => d.result === "fail").length ?? 0;

  return (
    <div className="flex flex-col gap-6 p-6">
      <div className="flex flex-col gap-1">
        <p className="text-sm"><Link href="/teach" className="text-purple-light underline underline-offset-2">Teach</Link></p>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold">Teach session · {client}</h1>
          <Status {...(TEACH_STATUS[status] ?? TEACH_STATUS.failed)} />
        </div>
      </div>

      {(status === "recording" || status === "uploaded" || status === "failed" || status === "blocked" || stale) && (
        <Section id="record-heading" title={status === "recording" ? "Record the task" : "Recipe"}>
          {draft?.error && <Notes items={[draft.error]} tone="red" />}
          <Recorder sessionId={session.id} extensionId={extensionId()} status={status} />
        </Section>
      )}

      {status === "drafting" && !stale && (
        <Section id="drafting-heading" title="Writing the recipe">
          <p className="text-sm text-text-dim">The recipe writer is working. This page shows the result when it is done.</p>
          <div><Button asChild><Link href={`/teach/${session.id}`}>Check again</Link></Button></div>
        </Section>
      )}

      {status === "blocked" && draft && (
        <Section id="check-heading" title="Checker result">
          <Status icon={TriangleAlert} word="Blocked: the recipe is not shown" tone="red" />
          <Notes items={draft.problems} tone="red" />
          {draft.warnings.length > 0 && <Notes items={draft.warnings} tone="amber" />}
          <p className="text-sm text-text-dim">
            Write the recipe again, or <Link href="/teach" className="text-purple-light underline underline-offset-2">record again</Link>.
          </p>
        </Section>
      )}

      {files && draft && (
        <>
          <Section id="recipe-heading" title={`Recipe draft · ${files.recipe.name}`}>
            <p className="text-sm">
              {files.recipe.steps.length} steps · {files.gates.length} gates · {Object.keys(files.fieldmap).length} fields ·
              domains <span className="font-mono">{files.recipe.domains.join(", ")}</span>
            </p>
            <Status {...DRY_RUN.pass} word="Checker passed" />
            {draft.warnings.length > 0 && (
              <div className="flex flex-col gap-1">
                <h3 className="text-sm font-semibold">Questions from the recipe writer</h3>
                <Notes items={draft.warnings} tone="amber" />
              </div>
            )}
          </Section>

          <Section id="dry-heading" title="Dry run on the recorded pages">
            {fails > 0 && <Notes items={[`${fails} ${fails === 1 ? "step fails" : "steps fail"} the dry run. A run would stop at ${fails === 1 ? "that step" : "those steps"} and hand it to you.`]} tone="amber" />}
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-text-dim">
                <tr className="h-8 border-b">
                  <th scope="col" className="pr-3 font-medium">Step</th>
                  <th scope="col" className="pr-3 font-medium">Result</th>
                  <th scope="col" className="font-medium">Detail</th>
                </tr>
              </thead>
              <tbody>
                {draft.dryRun.map((d) => (
                  <tr key={d.stepId} className="border-b align-top last:border-b-0">
                    <td className="py-1.5 pr-3"><span className="font-mono text-xs">{d.stepId}</span> {d.intent}</td>
                    <td className="py-1.5 pr-3"><Status {...DRY_RUN[d.result]} /></td>
                    <td className="py-1.5 text-text-dim break-words">{d.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>

          <Section id="place-heading" title="Where the skill goes">
            <p className="text-sm">
              {suggested && draft.placement
                ? <>Suggested: <strong>{agentName(suggested)}</strong> (matching words: {draft.placement.keywords.join(", ") || "none"}{draft.placement.domains.length ? `; same site: ${draft.placement.domains.join(", ")}` : ""}).</>
                : "No agent matches this recipe well. Choose one, or make a new agent."}
            </p>
            <form method="get" className="flex flex-wrap items-end gap-2">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="target" className="text-sm font-medium">Place</label>
                <select id="target" name="target" defaultValue={target} className={SELECT}>
                  {as.map((a) => (
                    <optgroup key={a.id} label={a.name}>
                      <option value={`agent:${a.id}`}>New sub-agent under {a.name}{a.id === suggested ? " (suggested)" : ""}</option>
                      {subs.filter((s) => s.agentId === a.id).map((s) => (
                        <option key={s.id} value={`sub:${s.id}`}>New version of {s.name}</option>
                      ))}
                    </optgroup>
                  ))}
                  <option value="new">New agent</option>
                </select>
              </div>
              <Button type="submit">Show diff for this place</Button>
            </form>
          </Section>

          <Section id="diff-heading" title="Changes you approve">
            {baseError && <Notes items={["The current version failed its integrity check, so the diff shows everything as new."]} tone="red" />}
            <SkillDiff before={base} after={files} />
          </Section>

          <Section id="approve-heading" title="Approve">
            <ApproveForm sessionId={session.id} target={target} baseSkillId={baseSkillId} defaultName={files.recipe.name} />
          </Section>
        </>
      )}

      {status === "approved" && (
        <Section id="done-heading" title="Approved">
          <p className="text-sm">
            {approved ? <>Signed as <strong>{approved.subagent}</strong> <span className="font-mono">v{approved.version}</span>. </> : null}
            <Link href="/skills" className="text-purple-light underline underline-offset-2">Open skills</Link>
          </p>
        </Section>
      )}
    </div>
  );
}
