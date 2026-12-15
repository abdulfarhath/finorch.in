import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { USAGE_TERMS as T } from "@orchesh/shared";
import { apiKeys, asc, eq, users } from "@orchesh/db";
import { ListEmpty } from "@/components/states";
import { RUN_STATUS } from "@/lib/run-words";
import { withRequestUser } from "@/lib/session";
import { loadTokensThisMonth } from "@/lib/shell-data";
import { monthSummary, perRun, perSession, perSubagent, type Split } from "@/lib/usage";
import { KeysPanel } from "../KeysPanel";
import { LimitCard } from "../LimitCard";

export const metadata: Metadata = { title: T.pageTitle };

const zBy = z.enum(["session", "run", "subagent"]).catch("session");
const TONE_CLASS = { green: "readout live", amber: "readout wait", red: "readout err", dim: "readout" } as const;

const n = (v: number) => v.toLocaleString("en-IN");
const day = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }).toLowerCase();

function Head({ first }: { first: string }) {
  return (
    <tr>
      <th scope="col">{first}</th>
      <th scope="col" className="num">{T.cols.input}</th>
      <th scope="col" className="num">{T.cols.output}</th>
      <th scope="col" className="num">{T.cols.cacheRead}</th>
      <th scope="col" className="num">{T.cols.cacheWrite}</th>
      <th scope="col" className="num">{T.cols.total}</th>
    </tr>
  );
}

function Nums({ s }: { s: Split }) {
  return (
    <>
      <td className="num readout">{n(s.input)}</td>
      <td className="num readout">{n(s.output)}</td>
      <td className="num readout">{n(s.cacheRead)}</td>
      <td className="num readout">{n(s.cacheWrite)}</td>
      <td className="num readout">{n(s.total)}</td>
    </>
  );
}

/**
 * D-168 / U10: Settings › Usage (was the /usage page, FX8.3): the API key and the monthly limit (they set what is used),
 * this month against the limit, then raw tokens per session, run and subagent. No billing. key_ciphertext is never
 * selected (D-provider1: the model ids are shown; the base URL stays on the server).
 */
export default async function SettingsUsagePage({ searchParams }: { searchParams: Promise<{ by?: string | string[] }> }) {
  const by = zBy.parse((await searchParams).by);
  const data = await withRequestUser(async (tx, user) => ({
    keys: await tx
      .select({ id: apiKeys.id, label: apiKeys.label, last4: apiKeys.keyLast4, status: apiKeys.status, provider: apiKeys.provider, modelSmall: apiKeys.modelSmall, modelLarge: apiKeys.modelLarge })
      .from(apiKeys)
      .orderBy(asc(apiKeys.createdAt)),
    settings: (await tx.select({ settings: users.settings }).from(users).where(eq(users.id, user.id)).limit(1))[0]?.settings,
    used: await loadTokensThisMonth(tx),
    month: await monthSummary(tx, user.id),
    sessions: by === "session" ? await perSession(tx) : [],
    runs: by === "run" ? await perRun(tx) : [],
    subagents: by === "subagent" ? await perSubagent(tx) : [],
  }));
  const { month } = data;
  const share = month.limit > 0 ? month.counted / month.limit : 0;
  const pct = Math.round(share * 100);
  const over = month.counted >= month.limit;
  const warn = pct >= month.warnPct;
  const rowsCount = by === "session" ? data.sessions.length : by === "run" ? data.runs.length : data.subagents.length;

  return (
    <>
      <KeysPanel keys={data.keys} active={data.settings?.aiProvider ?? "anthropic"} />
      <LimitCard monthlyTokenLimit={data.settings?.monthlyTokenLimit ?? 2_000_000} alertPct={data.settings?.alertPct ?? 80} used={data.used} />

      <section className="well card" aria-labelledby="month-h">
        <div className="section-head">
          <h2 id="month-h">{T.monthLabel}</h2>
          <span className={over ? "readout err" : warn ? "readout wait" : "readout"}>
            {over ? T.overLimit : warn ? T.overWarn(month.warnPct) : T.underWarn(month.warnPct)}
          </span>
        </div>
        <p className="readout">{T.monthLine(n(month.counted), n(month.limit), pct)}</p>
        <p className="readout">{T.rawLine(n(month.total))}</p>
        <div
          className="track"
          role="progressbar"
          aria-label={T.meterLabel}
          aria-valuenow={Math.min(100, pct)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuetext={T.monthLine(n(month.counted), n(month.limit), pct)}
        >
          <div className={warn || over ? "fill wait" : "fill"} style={{ width: `${Math.min(100, share * 100)}%` }} />
        </div>
      </section>

      <nav className="tabs" aria-label={T.filterLabel}>
        {(["session", "run", "subagent"] as const).map((k) => (
          <Link key={k} className="tab" href={`/settings/usage?by=${k}`} aria-current={by === k ? "page" : undefined}>
            {T.tabs[k]}
          </Link>
        ))}
      </nav>

      {rowsCount === 0 ? (
        <ListEmpty text={T.empty} />
      ) : (
        <div className="well tablebox">
          <table>
            {by === "session" && (
              <>
                <thead><Head first={T.cols.session} /></thead>
                <tbody>
                  {data.sessions.map((r) => (
                    <tr key={r.id ?? "none"}>
                      <th scope="row">{r.title ?? T.noSession}{r.id ? <span className="readout"> · {r.runs} {T.cols.runs}</span> : null}</th>
                      <Nums s={r} />
                    </tr>
                  ))}
                </tbody>
              </>
            )}
            {by === "run" && (
              <>
                <thead><Head first={T.cols.run} /></thead>
                <tbody>
                  {data.runs.map((r) => {
                    const st = RUN_STATUS[r.status];
                    return (
                      <tr key={r.id}>
                        <th scope="row">
                          <Link className="link" href={`/runs/${r.id}`}>{r.subagent ?? r.goal ?? T.runLabel(day(r.when))}</Link>
                          <span className={TONE_CLASS[st.tone]}> · {st.word.toLowerCase()}, {day(r.when)}</span>
                        </th>
                        <Nums s={r} />
                      </tr>
                    );
                  })}
                </tbody>
              </>
            )}
            {by === "subagent" && (
              <>
                <thead><Head first={T.cols.subagent} /></thead>
                <tbody>
                  {data.subagents.map((r) => (
                    <tr key={r.id ?? "none"}>
                      <th scope="row">
                        {r.subagent ?? T.noSubagent}
                        <span className="readout"> · {r.agent ? `${r.agent.toLowerCase()}, ` : ""}{r.runs} {T.cols.runs}</span>
                      </th>
                      <Nums s={r} />
                    </tr>
                  ))}
                </tbody>
              </>
            )}
          </table>
        </div>
      )}
      <p className="note">{T.note}</p>
    </>
  );
}
