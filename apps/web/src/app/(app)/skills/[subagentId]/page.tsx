import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { agents, and, desc, eq, inArray, isNotNull, rules, runs, skills, sql, subagents } from "@orchesh/db";
import { FIND_TERMS, HISTORY_TERMS, SKILL_RULES_TERMS as RT, SUBAGENT_TERMS as T, TERMS, type RecipeStep } from "@orchesh/shared";
import { Avatar, StatusChip } from "@/components/Avatar";
import { RunsTable } from "@/components/lists/RunsTable";
import { SkillDiff } from "@/components/SkillDiff";
import { ListEmpty } from "@/components/states";
import { fmtDay, fmtTok } from "@/lib/list-format";
import { loadRuns } from "@/lib/runs-list";
import { withRequestUser } from "@/lib/session";
import { loadAgents } from "@/lib/shell-data";
import { liveFiles, versionFiles } from "@/lib/skill-pages";
import { extensionId } from "@/lib/extension-id";
import { RunSubagentButton } from "./RunSubagentButton";
import { MergeSkill } from "./MergeSkill";
import { mergeTargets } from "@/lib/skills/find/merge";
import { RulesEditor } from "./RulesEditor";

// shortcut: the subagent page keeps the old `/skills/[subagentId]` route — upgrade: move it to `/subagents/[subagentId]` and redirect `/skills/*`
export const metadata: Metadata = { title: TERMS.subagent };

const isGateStep = (s: RecipeStep) => s.gate != null || s.by === "gate";
/** The value NAME a step types (session.x) or the file name it uploads; never the value. */
const valueFrom = (s: RecipeStep) => (s.file ? T.sessionFile(s.file) : (s.value ?? "—"));

/**
 * Soldier page (FX8.2, Soldier.html): signed version + signature state, saved steps (v3: intent, page, target label,
 * value name, who), your-turn steps, value names, last runs, versions with diff, sites and controls.
 * Value names only, never a value (R2, R3). No autonomy slider and no unlock counts (F-09).
 */
export default async function SubagentPage({
  params,
  searchParams,
}: {
  params: Promise<{ subagentId: string }>;
  searchParams: Promise<{ diff?: string }>;
}) {
  const id = z.uuid().safeParse((await params).subagentId);
  if (!id.success) notFound();
  const wantDiff = z.coerce.number().int().positive().safeParse((await searchParams).diff);

  const data = await withRequestUser(async (tx) => {
    const [row] = await tx.select({ sub: subagents, agent: agents }).from(subagents)
      .innerJoin(agents, eq(agents.id, subagents.agentId)).where(eq(subagents.id, id.data));
    if (!row) return null;
    const agentList = await loadAgents(tx);
    const versions = await tx.select().from(skills).where(eq(skills.subagentId, row.sub.id)).orderBy(desc(skills.version));
    const hasLive = versions.some((v) => v.status === "approved");
    // Verified like a run would (status, signature, bytes, hash): null = check failed.
    const live = hasLive ? await liveFiles(tx, row.sub.id) : null;
    const [stats] = await tx.select({
      n: sql<number>`count(*)::int`,
      avg: sql<number | null>`(avg(${runs.tokensTotal}) filter (where ${runs.status} = 'done'))::int`,
    }).from(runs).innerJoin(skills, eq(skills.id, runs.skillId)).where(eq(skills.subagentId, row.sub.id));
    const lastRuns = await loadRuns(tx, "all", { subagentId: row.sub.id, limit: 5 });
    const domains = live?.files.recipe.domains ?? [];
    const siteRules = domains.length
      ? await tx.select({ domain: rules.domain, action: rules.action, verdict: rules.verdict }).from(rules)
        .where(and(inArray(rules.domain, domains), isNotNull(rules.approvedAt)))
      : [];
    let diff = null;
    const pick = wantDiff.success ? versions.find((v) => v.version === wantDiff.data) : undefined;
    if (pick) {
      const prev = versions.find((v) => v.version < pick.version) ?? null; // newest first
      diff = { pick, prev, after: await versionFiles(tx, pick), before: prev ? await versionFiles(tx, prev) : null };
    }
    const targets = hasLive ? await mergeTargets(tx, row.sub.id) : [];
    const who = agentList.find((o) => o.id === row.agent.id)?.who ?? "gst";
    return { ...row, who, targets, versions, hasLive, live, stats, lastRuns, domains, siteRules, diff };
  });
  if (!data) notFound();
  const { sub, agent, who, targets, versions, hasLive, live, stats, lastRuns, domains, siteRules, diff } = data;
  const files = live?.files;
  const liveRow = versions.find((v) => v.status === "approved");
  const steps = files?.recipe.steps ?? [];
  const yours = steps.filter(isGateStep).length;
  const fileNames = [...new Set(steps.flatMap((s) => (s.file ? [s.file] : [])))];
  const state = hasLive && !live ? "blocked" : "idle";

  return (
    <>
      <nav className="crumb" aria-label={T.crumb}>
        <Link className="link readout" href="/agents">{TERMS.agents}</Link>
        <span className="muted" aria-hidden="true">/</span>
        <Link className="link readout" href={`/agents?open=${encodeURIComponent(agent.id)}`}>{agent.name.toLowerCase()}</Link>
        <span className="muted" aria-hidden="true">/</span>
        <span className="readout" aria-current="page">{sub.name.toLowerCase()}</span>
      </nav>

      <section className="hero" aria-labelledby="subagent-title">
        <Avatar role="subagent" palette={who} size={96} decorative />
        <div className="hero-text">
          <h1 id="subagent-title">{T.title(sub.name)}</h1>
          <div className="meta">
            {state === "blocked" && <StatusChip state="blocked" />}
            <span className="readout">{T.agentOf(agent.name)}</span>
            {liveRow ? (
              live
                ? <span className="readout live">{T.signed(liveRow.version, liveRow.approvedAt ? fmtDay(liveRow.approvedAt) : "")}</span>
                : <span className="readout err">{T.signatureFailed(liveRow.version)}</span>
            ) : <span className="readout">{T.noLive}</span>}
            <span className="readout">{T.runsAvg(stats?.n ?? 0, stats?.avg != null ? fmtTok(stats.avg) : null)}</span>
          </div>
        </div>
      </section>

      {hasLive && !live && <p className="errline" role="alert">{T.verifyFailed}</p>}

      <section className="panel" aria-labelledby="subagent-steps">
        <div className="section-head">
          <h2 id="subagent-steps">{T.savedSteps}</h2>
          {files && (
            <span className="readout">
              {T.stepsCount(steps.length, yours)}
              {" · "}
              <a className="link" href={`/skills/${sub.id}/export`} download aria-label={T.exportAria}>{T.export}</a>
            </span>
          )}
        </div>
        {steps.length === 0 ? <ListEmpty text={T.noSteps} who={who} /> : (
          <div className="well tablebox">
            <table>
              <caption className="sr-only">{T.stepsCaption}</caption>
              <thead>
                <tr>
                  <th scope="col" className="num">{T.cols.no}</th>
                  <th scope="col">{T.cols.step}</th>
                  <th scope="col">{T.cols.page}</th>
                  <th scope="col">{T.cols.target}</th>
                  <th scope="col">{T.cols.valueFrom}</th>
                  <th scope="col">{T.cols.who}</th>
                </tr>
              </thead>
              <tbody>
                {steps.map((s, i) => (
                  <tr key={s.id}>
                    <th scope="row" className="num">{i + 1}</th>
                    <td>{s.intent}</td>
                    <td className="readout">{s.page}</td>
                    <td className="readout">{s.target?.label[0] ? T.label(s.target.label[0]) : "—"}</td>
                    <td className="readout">{valueFrom(s)}</td>
                    <td className={isGateStep(s) ? "readout wait" : "readout"}>{isGateStep(s) ? T.who.you : T.who.replay}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {files && (
        <div className="split">
          <section className="panel" aria-labelledby="subagent-gates">
            <div className="section-head"><h2 id="subagent-gates">{T.gates}</h2></div>
            <p className="note">{T.gatesNote}</p>
            {files.gates.length === 0 ? <p className="muted small">{T.noGates}</p> : (
              <ul className="well rows">
                {files.gates.map((g) => (
                  <li key={`${g.kind}@${g.where.step_id}`}>
                    <div className="row-text">
                      <span className="row-title">{g.kind.toLowerCase()}</span>
                      <span className="readout wait">{T.gateAt(TERMS.gate, g.where.step_id)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel" aria-labelledby="subagent-values">
            <div className="section-head"><h2 id="subagent-values">{T.values}</h2></div>
            <p className="note">{T.valuesNote}</p>
            {Object.keys(files.fieldmap).length + fileNames.length === 0 ? <p className="muted small">{T.noValues}</p> : (
              <ul className="well rows">
                {Object.entries(files.fieldmap).map(([name, f]) => (
                  <li key={name}>
                    <div className="row-text">
                      <span className="row-title">{f.label}</span>
                      <span className="readout">{name}</span>
                    </div>
                  </li>
                ))}
                {fileNames.map((name) => (
                  <li key={name}>
                    <div className="row-text">
                      <span className="row-title">{T.sessionFile(name)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {live && (
        <section className="panel" aria-labelledby="subagent-rules">
          <div className="section-head"><h2 id="subagent-rules">{RT.title}</h2></div>
          <RulesEditor subagentId={sub.id} versionId={live.skill.id} rules={files?.rules} />
        </section>
      )}

      <section className="panel" aria-labelledby="subagent-runs">
        <div className="section-head">
          <h2 id="subagent-runs">{T.lastRuns}</h2>
          <Link className="link readout" href={`/skills/${sub.id}/history`}>{HISTORY_TERMS.pageTitle}</Link>
        </div>
        {lastRuns.length === 0 ? <p className="muted small">{T.noRuns}</p> : <RunsTable rows={lastRuns} caption={T.lastRuns} hideSubagent />}
      </section>

      <div className="split">
        <section className="panel" aria-labelledby="subagent-versions">
          <div className="section-head"><h2 id="subagent-versions">{T.versions}</h2></div>
          <ul className="well rows">
            {versions.map((v) => (
              <li key={v.id} aria-current={diff?.pick.id === v.id ? "true" : undefined}>
                <div className="row-text">
                  <span className="row-title">{v.status === "approved" ? T.current(v.version) : T.versionWord(v.version)}</span>
                  <span className={v.status === "approved" ? "readout live" : v.status === "draft" ? "readout wait" : "readout"}>
                    {[fmtDay(v.approvedAt ?? v.createdAt), T.versionState[v.status] ?? v.status].join(", ")}
                  </span>
                </div>
                {v.status !== "draft" && (
                  <Link className="btn btn--secondary btn--sm" href={`/skills/${sub.id}?diff=${v.version}#diff`} aria-label={T.diffAria(v.version)}>
                    {T.diff}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </section>

        <div className="panel">
          <section className="panel" aria-labelledby="subagent-sites">
            <div className="section-head"><h2 id="subagent-sites">{T.sites}</h2></div>
            {domains.length === 0 ? <p className="muted small">—</p> : (
              <ul className="well rows">
                {domains.map((d) => {
                  const mine = siteRules.filter((r) => r.domain === d);
                  return (
                    <li key={d}>
                      <div className="row-text">
                        <span className="row-title">{d}</span>
                        <span className={mine.some((r) => r.verdict !== "allow") ? "readout wait" : "readout"}>
                          {mine.length ? mine.map((r) => `${r.action === "*" ? "all" : r.action.replace(/_/g, " ")}: ${r.verdict}`).join(", ") : T.noRule}
                        </span>
                      </div>
                      <Link className="btn btn--secondary btn--sm" href="/settings/sites">{T.rules}</Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          <section className="panel" aria-labelledby="subagent-control">
            <div className="section-head"><h2 id="subagent-control">{T.control}</h2></div>
            <div className="btns">
              {live && <RunSubagentButton subagentId={sub.id} extensionId={extensionId()} />}
            </div>
            {hasLive && (
              <details className="merge">
                <summary className="link readout">{FIND_TERMS.merge.heading}</summary>
                <MergeSkill dropId={sub.id} targets={targets} />
              </details>
            )}
          </section>
        </div>
      </div>

      {diff && (
        <section className="panel" id="diff" aria-labelledby="subagent-diff">
          <div className="section-head"><h2 id="subagent-diff">{T.diffTitle(diff.pick.version, diff.prev?.version ?? null)}</h2></div>
          {!diff.after || (diff.prev && !diff.before)
            ? <p className="errline" role="alert">{T.diffFailed}</p>
            : <div className="well pad"><SkillDiff before={diff.before} after={diff.after} /></div>}
        </section>
      )}
    </>
  );
}
