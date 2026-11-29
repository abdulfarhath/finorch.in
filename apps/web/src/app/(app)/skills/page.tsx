import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { OFFICERS_TERMS as T, TERMS } from "@orchesh/shared";
import { Avatar } from "@/components/Avatar";
import { ListEmpty } from "@/components/states";
import { fmtTok } from "@/lib/list-format";
import { loadOfficersPage, type SoldierState } from "@/lib/officers-page";
import { withRequestUser } from "@/lib/session";

export const metadata: Metadata = { title: T.pageTitle };

const zSlug = z.string().max(60).regex(/^[a-z0-9-]+$/).optional().catch(undefined);
const OFFICER_TONE = { working: "readout live", waiting: "readout wait", blocked: "readout err", done: "readout live", idle: "readout" } as const;
const SOLDIER_TONE: Record<SoldierState, string> = { ready: "readout live", save: "readout wait", failed: "readout err", none: "readout" };

/**
 * Officers page (FX8.2, Officers.html): officer cards, then every soldier with version, runs, avg tokens and state.
 * `?officer=<slug>` (side nav) shows that officer's soldiers only. No autonomy slider (F-09).
 */
export default async function OfficersPage({ searchParams }: { searchParams: Promise<{ officer?: string | string[] }> }) {
  const slug = zSlug.parse((await searchParams).officer);
  const { officers, soldiers } = await withRequestUser((tx) => loadOfficersPage(tx));
  const picked = slug ? officers.find((o) => o.slug === slug) : undefined;
  const shown = picked ? soldiers.filter((s) => s.agentId === picked.id) : soldiers;

  return (
    <>
      <div className="section-head"><h1>{T.pageTitle}</h1></div>

      {officers.length === 0 ? (
        <ListEmpty text={T.empty} action={{ label: TERMS.giveOrder, href: "/" }} />
      ) : (
        <>
          <section className="panel" aria-labelledby="officers-all">
            <div className="section-head">
              <h2 id="officers-all">{T.allOfficers}</h2>
              <span className="readout">{T.summary(officers.length, soldiers.length)}</span>
            </div>
            <ul className="officers">
              {officers.map((o) => {
                const first = soldiers.find((s) => s.agentId === o.id);
                return (
                  <li key={o.id} className="well officer" aria-current={picked?.id === o.id ? "true" : undefined}>
                    <Avatar role="agent" palette={o.who} working={o.state === "working"} size={96} decorative />
                    <h3>
                      <Link className="link" href={`/skills?officer=${encodeURIComponent(o.slug)}`}>{o.name.toLowerCase()}</Link>
                    </h3>
                    <span className={OFFICER_TONE[o.state]}>{TERMS.stateLabel[o.state]}</span>
                    <span className="small muted">{T.soldierCount(o.soldiers)}</span>
                    {first ? (
                      <Link className="btn btn--secondary btn--sm" href={`/skills/${first.id}`} aria-label={T.openAria(first.name)}>
                        {first.name.toLowerCase()}
                      </Link>
                    ) : (
                      <Link className="btn btn--secondary btn--sm" href="/">{T.trainSoldier}</Link>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="panel" id="soldiers" aria-labelledby="officers-soldiers">
            <div className="section-head">
              <h2 id="officers-soldiers">{picked ? T.soldiersOf(picked.name.toLowerCase()) : T.soldiers}</h2>
              {(picked || slug) && <Link className="link readout" href="/skills">{T.showAll}</Link>}
            </div>
            {slug && !picked && <p className="note" role="status">{T.unknownOfficer}</p>}
            {shown.length === 0 ? (
              <ListEmpty text={T.noSoldiers} who={picked?.who} action={{ label: T.trainSoldier, href: "/" }} />
            ) : (
              <div className="well tablebox">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{T.cols.soldier}</th>
                      <th scope="col">{T.cols.officer}</th>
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
                        <td>{s.officer.toLowerCase()}</td>
                        <td className="readout">{s.live ? T.version(s.live) : s.draftSkillId ? T.draft : T.noVersion}</td>
                        <td className="num readout">{s.runs}</td>
                        <td className="num readout">{s.avgTokens == null ? "—" : fmtTok(s.avgTokens)}</td>
                        <td className={SOLDIER_TONE[s.state]}>{T.state[s.state]}</td>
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
