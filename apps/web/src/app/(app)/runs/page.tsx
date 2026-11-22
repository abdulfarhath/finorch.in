import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { RUNS_TERMS as T } from "@orchesh/shared";
import { RunsTable } from "@/components/lists/RunsTable";
import { ListEmpty } from "@/components/states";
import { RUN_FILTERS, RUNS_LIMIT, loadRuns, runCounts, type RunFilter } from "@/lib/runs-list";
import { withRequestUser } from "@/lib/session";

export const metadata: Metadata = { title: T.pageTitle };

const zFilter = z.enum(RUN_FILTERS).catch("all");

/** Runs list (FX8.1, Runs.html): filter tabs with counts, newest runs first; a row opens /runs/[id]. */
export default async function RunsPage({ searchParams }: { searchParams: Promise<{ state?: string | string[] }> }) {
  const filter: RunFilter = zFilter.parse((await searchParams).state);
  const { rows, counts } = await withRequestUser(async (tx) => ({
    rows: await loadRuns(tx, filter),
    counts: await runCounts(tx),
  }));

  return (
    <>
      <div className="section-head"><h1>{T.pageTitle}</h1></div>
      <nav className="tabs" aria-label={T.filterLabel}>
        {RUN_FILTERS.map((f) => (
          <Link key={f} className="tab" href={f === "all" ? "/runs" : `/runs?state=${f}`} aria-current={f === filter ? "page" : undefined}>
            {T.filterCount(T.filters[f], counts[f])}
          </Link>
        ))}
      </nav>
      {rows.length === 0 ? (
        counts.all === 0
          ? <ListEmpty text={T.empty} action={{ label: T.giveOrder, href: "/" }} />
          : <ListEmpty text={T.emptyFilter} />
      ) : (
        <>
          <RunsTable rows={rows} caption={T.caption} />
          {rows.length >= RUNS_LIMIT && <p className="note">{T.more(RUNS_LIMIT)}</p>}
        </>
      )}
    </>
  );
}
