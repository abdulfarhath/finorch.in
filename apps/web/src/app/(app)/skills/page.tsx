import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { SUBAGENT_LIST_TERMS as T, TERMS } from "@orchesh/shared";
import { Avatar } from "@/components/Avatar";
import { ListEmpty } from "@/components/states";
import { fmtTok } from "@/lib/list-format";
import { loadSubagentsPage, type SubagentState } from "@/lib/subagents-page";
import { withRequestUser } from "@/lib/session";

export const metadata: Metadata = { title: T.pageTitle };

const zSlug = z.string().max(60).regex(/^[a-z0-9-]+$/).optional().catch(undefined);
const AGENT_TONE = { working: "readout live", waiting: "readout wait", blocked: "readout err", done: "readout live", idle: "readout" } as const;
const SUBAGENT_TONE: Record<SubagentState, string> = { ready: "readout live", save: "readout wait", failed: "readout err", none: "readout" };

/**
 * Subagents list (FX8.2, Officers.html): agent cards, then every subagent with version, runs, avg tokens and state.
 * `?agent=<slug>` shows that agent's subagents only. No autonomy slider (F-09).
 */
export default async function AgentsPage({ searchParams }: { searchParams: Promise<{ agent?: string | string[] }> }) {
  const slug = zSlug.parse((await searchParams).agent);
  const { agents, subagents } = await withRequestUser((tx) => loadSubagentsPage(tx));
  const picked = slug ? agents.find((o) => o.slug === slug) : undefined;
  const shown = picked ? subagents.filter((s) => s.agentId === picked.id) : subagents;

  return (
    <>
      <div className="section-head"><h1>{T.pageTitle}</h1></div>

      {agents.length === 0 ? (
        <ListEmpty text={T.empty} action={{ label: TERMS.giveOrder, href: "/" }} />
      ) : (
        <>
          <section className="panel" aria-labelledby="agents-all">
            <div className="section-head">
              <h2 id="agents-all">{T.allAgents}</h2>
              <span className="readout">{T.summary(agents.length, subagents.length)}</span>
            </div>
            <ul className="agent-tiles">
              {agents.map((o) => {
                const first = subagents.find((s) => s.agentId === o.id);
                return (
                  <li key={o.id} className="well agent-tile" aria-current={picked?.id === o.id ? "true" : undefined}>
                    <Avatar role="agent" palette={o.who} working={o.state === "working"} size={96} decorative />
                    <h3>
                      <Link className="link" href={`/skills?agent=${encodeURIComponent(o.slug)}`}>{o.name.toLowerCase()}</Link>
                    </h3>
                    <span className={AGENT_TONE[o.state]}>{TERMS.stateLabel[o.state]}</span>
                    <span className="small muted">{T.subagentCount(o.subagents)}</span>
                    {first ? (
                      <Link className="btn btn--secondary btn--sm" href={`/skills/${first.id}`} aria-label={T.openAria(first.name)}>
                        {first.name.toLowerCase()}
                      </Link>
                    ) : (
                      <Link className="btn btn--secondary btn--sm" href="/">{T.trainSubagent}</Link>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="panel" id="subagents" aria-labelledby="agents-subagents">
            <div className="section-head">
              <h2 id="agents-subagents">{picked ? T.subagentsOf(picked.name.toLowerCase()) : T.subagents}</h2>
              {(picked || slug) && <Link className="link readout" href="/skills">{T.showAll}</Link>}
            </div>
            {slug && !picked && <p className="note" role="status">{T.unknownAgent}</p>}
            {shown.length === 0 ? (
              <ListEmpty text={T.noSubagents} who={picked?.who} action={{ label: T.trainSubagent, href: "/" }} />
            ) : (
              <div className="well tablebox">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{T.cols.subagent}</th>
                      <th scope="col">{T.cols.agent}</th>
                      <th scope="col">{T.cols.version}</th>
                      <th scope="col" className="num">{T.cols.runs}</th>
                      <th scope="col" className="num">{T.cols.avgTokens}</th>
                      <th scope="col">{T.cols.state}</th>
                      <th scope="col"><span className="sr-only">{T.cols.action}</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((s) => (
                      <tr key={s.id}>
                        <th scope="row">
                          <span className="who-cell">
                            <Avatar role="subagent" palette={s.who} working={s.avatar === "working"} size={32} decorative />
                            <Link className="link" href={`/skills/${s.id}`}>{s.name}</Link>
                          </span>
                        </th>
                        <td>{s.agent.toLowerCase()}</td>
                        <td className="readout">{s.live ? T.version(s.live) : s.draftSkillId ? T.draft : T.noVersion}</td>
                        <td className="num readout">{s.runs}</td>
                        <td className="num readout">{s.avgTokens == null ? "—" : fmtTok(s.avgTokens)}</td>
                        <td className={SUBAGENT_TONE[s.state]}>{T.state[s.state]}</td>
                        <td className="act">
                          {s.draftSkillId ? (
                            <Link className="btn btn--secondary btn--sm" href={`/skills/save/${s.draftSkillId}`} aria-label={T.reviewAria(s.name)}>
                              {T.review}
                            </Link>
                          ) : (
                            <Link className="btn btn--secondary btn--sm" href={`/skills/${s.id}`} aria-label={T.openAria(s.name)}>
                              {T.open}
                            </Link>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}
