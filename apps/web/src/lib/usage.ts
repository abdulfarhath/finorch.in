/** Usage page reads (docs/09 Usage). Every number is a SQL aggregate over ai_usage under RLS (R13, R14). Read only. */
import { aiUsage, eq, isNull, sql, users, type Tx } from "@orchesh/db";
import { zTier, type AiPurpose, type RunStatus } from "@orchesh/shared";

/** Tokens of one ai_usage row. Cache tokens count too, as in the ai-proxy caps. */
const tokensOf = sql`${aiUsage.inputT} + ${aiUsage.outputT} + ${aiUsage.cacheReadT} + ${aiUsage.cacheWriteT}`;
const ROW_TOKENS = sql.raw("u.input_t + u.output_t + u.cache_read_t + u.cache_write_t");
const sumOf = (col: (typeof aiUsage)["inputT" | "outputT" | "cacheReadT" | "cacheWriteT"]) => sql<number>`coalesce(sum(${col}), 0)::bigint`.mapWith(Number);

/** Same window as the monthly cap in packages/ai-proxy (1st of the month, 00:00 UTC). */
const MONTH_START = sql`date_trunc('month', now(), 'UTC')`;
/** Days are counted in India time. */
const TZ = "Asia/Kolkata";

export async function monthSummary(tx: Tx, userId: string) {
  const [u] = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, userId)).limit(1);
  const [s] = await tx
    .select({
      calls: sql<number>`count(*)::int`,
      input: sumOf(aiUsage.inputT),
      output: sumOf(aiUsage.outputT),
      cacheRead: sumOf(aiUsage.cacheReadT),
      cacheWrite: sumOf(aiUsage.cacheWriteT),
    })
    .from(aiUsage)
    .where(sql`${aiUsage.createdAt} >= ${MONTH_START}`);
  const split = s ?? { calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  return {
    ...split,
    used: split.input + split.output + split.cacheRead + split.cacheWrite,
    limit: u?.settings.monthlyTokenLimit ?? 2_000_000,
    alertPct: u?.settings.alertPct ?? 80,
  };
}

/** Last 30 days in India time, newest first, days without calls included as 0. */
export async function perDay(tx: Tx) {
  const { rows } = await tx.execute<{ day: string; calls: number; tokens: string }>(sql`
    select to_char(d, 'YYYY-MM-DD') as day, count(u.id)::int as calls, coalesce(sum(${ROW_TOKENS}), 0)::bigint as tokens
    from generate_series(((now() at time zone ${TZ})::date - 29)::timestamp, (now() at time zone ${TZ})::date::timestamp, interval '1 day') d
    left join ai_usage u on (u.created_at at time zone ${TZ})::date = d::date
    group by d
    order by d desc`);
  return rows.map((r) => ({ day: r.day, calls: r.calls, tokens: Number(r.tokens) }));
}

/** All time, per sub-agent: runs and the tokens of the AI calls in those runs. */
export async function perSubagent(tx: Tx) {
  const { rows } = await tx.execute<{ id: string; agent: string; subagent: string; runs: number; tokens: string }>(sql`
    select s.id, a.name as agent, s.name as subagent, count(distinct r.id)::int as runs,
      coalesce(sum(${ROW_TOKENS}), 0)::bigint as tokens
    from runs r
    join skills k on k.id = r.skill_id
    join subagents s on s.id = k.subagent_id
    join agents a on a.id = s.agent_id
    left join ai_usage u on u.run_id = r.id
    group by s.id, a.name, s.name
    order by tokens desc, s.name`);
  return rows.map((r) => ({ ...r, tokens: Number(r.tokens) }));
}

/**
 * Latest 50 runs. A run is a replay when it is not the first run of its skill version (by started_at,
 * then created_at) for this user; RLS limits the window to this user's runs.
 */
// shortcut: first run vs replay is a row_number() over all of the user's runs on every page load — upgrade: store a first_run flag on runs in createRun, or index runs (skill_id, started_at)
export async function latestRuns(tx: Tx) {
  const { rows } = await tx.execute<{
    id: string; status: RunStatus; started_at: string | null; first_run: boolean; version: number;
    subagent: string; client: string; calls: number; tokens: string; t1: number; tiered: number;
  }>(sql`
    with ranked as (
      select r.id, r.skill_id, r.task_id, r.status, r.started_at, r.created_at,
        row_number() over (partition by r.skill_id order by r.started_at asc nulls last, r.created_at asc, r.id) as n
      from runs r
    )
    select x.id, x.status, x.started_at, x.n = 1 as first_run, k.version, s.name as subagent, c.display_name as client,
      coalesce(us.calls, 0)::int as calls, coalesce(us.tokens, 0)::bigint as tokens,
      coalesce(st.t1, 0)::int as t1, coalesce(st.tiered, 0)::int as tiered
    from ranked x
    join skills k on k.id = x.skill_id
    join subagents s on s.id = k.subagent_id
    join tasks t on t.id = x.task_id
    join clients c on c.id = t.client_id
    left join lateral (
      select count(*) as calls, sum(${ROW_TOKENS}) as tokens from ai_usage u where u.run_id = x.id
    ) us on true
    left join lateral (
      select count(*) filter (where rs.tier = ${zTier.enum.T1_cache}) as t1, count(rs.tier) as tiered
      from run_steps rs where rs.run_id = x.id
    ) st on true
    order by x.created_at desc
    limit 50`);
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    startedAt: r.started_at ? new Date(r.started_at) : null,
    firstRun: r.first_run,
    version: r.version,
    subagent: r.subagent,
    client: r.client,
    calls: r.calls,
    tokens: Number(r.tokens),
    t1Share: r.tiered > 0 ? r.t1 / r.tiered : null,
  }));
}

/** AI calls with no run (chat, site legality, teach), all time, per purpose. */
export async function outsideRuns(tx: Tx) {
  return tx
    .select({
      purpose: aiUsage.purpose,
      calls: sql<number>`count(*)::int`,
      tokens: sql<number>`coalesce(sum(${tokensOf}), 0)::bigint`.mapWith(Number),
    })
    .from(aiUsage)
    .where(isNull(aiUsage.runId))
    .groupBy(aiUsage.purpose)
    .orderBy(sql`3 desc`);
}

export const PURPOSE_LABEL: Record<AiPurpose, string> = {
  resolve: "Resolve a step",
  recipe_write: "Teach: write recipe",
  legality_proposal: "Site legality",
  orchestrator: "Chat",
  change_summary: "Change summary",
  eval: "Eval",
};
