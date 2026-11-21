import type { Metadata } from "next";
import { Ban, CircleCheck, CircleX, Clock, Hand, Loader, Pause, TriangleAlert } from "lucide-react";
import type { RunStatus } from "@orchesh/shared";
import { Status } from "@/app/(app)/settings/Status";
import { withRequestUser } from "@/lib/session";
import { latestRuns, monthSummary, outsideRuns, perDay, perSubagent, PURPOSE_LABEL } from "@/lib/usage";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Usage" };

const n = (v: number) => v.toLocaleString("en-IN");
const pct = (v: number) => `${Math.round(v * 100)}%`;
const fmt = (d: Date | null) =>
  d ? d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "—";
const fmtDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", weekday: "short", timeZone: "UTC" });

const th = "h-8 px-3 text-left text-xs font-medium text-text-dim";
const thNum = `${th} text-right`;
const td = "h-9 px-3";
const tdNum = `${td} text-right font-mono`;

/** State = icon + word + colour (docs/09 U3). Amber only where the user is needed. */
const RUN_STATUS = {
  queued: { icon: Clock, word: "Queued", tone: "dim" },
  running: { icon: Loader, word: "Running", tone: "green" },
  waiting_human: { icon: Hand, word: "Needs you", tone: "amber" },
  paused: { icon: Pause, word: "Paused", tone: "dim" },
  ready_to_submit: { icon: Hand, word: "Ready for you to submit", tone: "amber" },
  done: { icon: CircleCheck, word: "Done", tone: "green" },
  failed: { icon: CircleX, word: "Failed", tone: "red" },
  stopped: { icon: Ban, word: "Stopped", tone: "red" },
} satisfies Record<RunStatus, React.ComponentProps<typeof Status>>;

function Section({ id, title, note, children }: { id: string; title: string; note?: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 rounded-xl border bg-surface p-4">
      <div className="flex flex-col gap-1">
        <h2 id={id} className="font-medium">
          {title}
        </h2>
        {note && <p className="text-sm text-text-dim">{note}</p>}
      </div>
      {children}
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="text-sm text-text-dim">{text}</p>;
}

export default async function UsagePage() {
  // All reads under RLS as the signed-in user. Nothing here writes.
  const { month, days, subagents, runs, outside } = await withRequestUser(async (tx, user) => ({
    month: await monthSummary(tx, user.id),
    days: await perDay(tx),
    subagents: await perSubagent(tx),
    runs: await latestRuns(tx),
    outside: await outsideRuns(tx),
  }));

  const share = month.limit > 0 ? month.used / month.limit : 0;
  const overAlert = share * 100 >= month.alertPct;
  const overLimit = month.used >= month.limit;
  const maxDay = Math.max(1, ...days.map((d) => d.tokens));
  const split = [
    { label: "Input", v: month.input },
    { label: "Output", v: month.output },
    { label: "Cache read", v: month.cacheRead },
    { label: "Cache write", v: month.cacheWrite },
  ];

  return (
    <div className="flex max-w-5xl flex-col gap-4 p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">Usage</h1>
        <p className="text-sm text-text-dim">
          Tokens recorded for every AI call, from your own API key. Orchesh does not bill you.
        </p>
      </div>

      <Section
        id="month-heading"
        title="This month"
        note="From the 1st, 00:00 UTC: the same window your monthly limit uses. Cache tokens count toward the limit."
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-sm">
            <span className="font-mono text-lg">{n(month.used)}</span>
            <span className="text-text-dim">
              {" "}
              of <span className="font-mono">{n(month.limit)}</span> tokens · <span className="font-mono">{pct(share)}</span> ·{" "}
              <span className="font-mono">{n(month.calls)}</span> AI calls
            </span>
          </p>
          {overLimit ? (
            <Status icon={TriangleAlert} word="Needs you: limit reached, AI calls stop until next month" tone="amber" />
          ) : overAlert ? (
            <Status icon={TriangleAlert} word={`Needs you: past your ${month.alertPct}% alert`} tone="amber" />
          ) : (
            <Status icon={CircleCheck} word={`Under your ${month.alertPct}% alert`} tone="dim" />
          )}
        </div>
        <div
          role="meter"
          aria-label="Tokens used this month"
          aria-valuemin={0}
          aria-valuemax={month.limit}
          aria-valuenow={Math.min(month.used, month.limit)}
          aria-valuetext={`${n(month.used)} of ${n(month.limit)} tokens, ${pct(share)}`}
          className="relative h-2 overflow-hidden rounded-full bg-surface-2"
        >
          <div
            className={cn("h-full rounded-full", overAlert ? "bg-amber" : "bg-text-dim")}
            style={{ width: `${Math.min(100, share * 100)}%` }}
          />
          <div
            aria-hidden
            title={`Alert at ${month.alertPct}%`}
            className="absolute inset-y-0 w-px bg-text"
            style={{ left: `${Math.min(100, month.alertPct)}%` }}
          />
        </div>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {split.map((s) => (
            <div key={s.label} className="flex flex-col gap-0.5">
              <dt className="text-xs text-text-dim">{s.label}</dt>
              <dd className="font-mono">{n(s.v)}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section id="runs-heading" title="Runs" note="Latest 50. A replay is any later run of the same skill version. T1 share: steps resolved from the cache.">
        {runs.length === 0 ? (
          <Empty text="No runs yet." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b">
                <tr>
                  <th scope="col" className={th}>Run</th>
                  <th scope="col" className={th}>Sub-agent</th>
                  <th scope="col" className={th}>Client</th>
                  <th scope="col" className={th}>Status</th>
                  <th scope="col" className={th}>Kind</th>
                  <th scope="col" className={thNum}>Tokens</th>
                  <th scope="col" className={thNum}>AI calls</th>
                  <th scope="col" className={thNum}>T1 share</th>
                  <th scope="col" className={th}>Started</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id} className="border-b last:border-0">
                    <th scope="row" className={`${td} text-left font-mono font-normal`}>
                      <abbr title={r.id} className="no-underline">{r.id.slice(-8)}</abbr>
                    </th>
                    <td className={td}>
                      {r.subagent} <span className="font-mono text-text-dim">v{r.version}</span>
                    </td>
                    <td className={td}>{r.client}</td>
                    <td className={td}><Status {...RUN_STATUS[r.status]} /></td>
                    <td className={cn(td, r.firstRun ? "" : "text-text-dim")}>{r.firstRun ? "First run" : "Replay"}</td>
                    <td className={tdNum}>{n(r.tokens)}</td>
                    <td className={tdNum}>{n(r.calls)}</td>
                    <td className={tdNum}>{r.t1Share === null ? "—" : pct(r.t1Share)}</td>
                    <td className={`${td} font-mono whitespace-nowrap`}>{fmt(r.startedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section id="subagents-heading" title="Per sub-agent" note="All runs so far.">
        {subagents.length === 0 ? (
          <Empty text="No runs yet." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b">
                <tr>
                  <th scope="col" className={th}>Sub-agent</th>
                  <th scope="col" className={thNum}>Tokens</th>
                  <th scope="col" className={thNum}>Runs</th>
                  <th scope="col" className={thNum}>Avg tokens per run</th>
                </tr>
              </thead>
              <tbody>
                {subagents.map((s) => (
                  <tr key={s.id} className="border-b last:border-0">
                    <th scope="row" className={`${td} text-left font-normal`}>
                      <span className="text-text-dim">{s.agent} · </span>
                      {s.subagent}
                    </th>
                    <td className={tdNum}>{n(s.tokens)}</td>
                    <td className={tdNum}>{n(s.runs)}</td>
                    <td className={tdNum}>{s.runs > 0 ? n(Math.round(s.tokens / s.runs)) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section id="outside-heading" title="Calls outside runs" note="Chat, site legality and teach. All time.">
        {outside.length === 0 ? (
          <Empty text="No AI calls outside runs yet." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b">
                <tr>
                  <th scope="col" className={th}>Purpose</th>
                  <th scope="col" className={thNum}>AI calls</th>
                  <th scope="col" className={thNum}>Tokens</th>
                </tr>
              </thead>
              <tbody>
                {outside.map((o) => (
                  <tr key={o.purpose} className="border-b last:border-0">
                    <th scope="row" className={`${td} text-left font-normal`}>{PURPOSE_LABEL[o.purpose]}</th>
                    <td className={tdNum}>{n(o.calls)}</td>
                    <td className={tdNum}>{n(o.tokens)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section id="days-heading" title="Per day" note="Last 30 days, India time.">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b">
              <tr>
                <th scope="col" className={th}>Date</th>
                <th scope="col" className={thNum}>AI calls</th>
                <th scope="col" className={thNum}>Tokens</th>
                <th scope="col" className={`${th} w-1/3`}><span className="sr-only">Share of the busiest day</span></th>
              </tr>
            </thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.day} className="border-b last:border-0">
                  <th scope="row" className={`${td} text-left font-mono font-normal whitespace-nowrap`}>
                    <time dateTime={d.day}>{fmtDay(d.day)}</time>
                  </th>
                  <td className={cn(tdNum, d.calls === 0 && "text-text-dim")}>{n(d.calls)}</td>
                  <td className={cn(tdNum, d.tokens === 0 && "text-text-dim")}>{n(d.tokens)}</td>
                  <td className={td} aria-hidden>
                    <div className="h-1.5 rounded-full bg-border-strong" style={{ width: `${(d.tokens / maxDay) * 100}%` }} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}
