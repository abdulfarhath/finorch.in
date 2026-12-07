/** Usage page reads (FX8.3). Every number is a SQL aggregate over ai_usage under RLS. Read only; tokens, never money. */
import { aiUsage, eq, runs, skills, sql, users, type Tx } from "@orchesh/db";
import { weightedTokens } from "@orchesh/ai-proxy";
import type { RunStatus } from "@orchesh/shared";

const sumOf = (col: (typeof aiUsage)["inputT" | "outputT" | "cacheReadT" | "cacheWriteT"]) =>
  sql<number>`coalesce(sum(${col}), 0)::bigint`.mapWith(Number);

/** Same window as the monthly cap in packages/ai-proxy (1st of the month, 00:00 UTC). */
const MONTH_START = sql`date_trunc('month', now(), 'UTC')`;

/** CORE3 A3: what the caps count (cache read 0.1x, cache write 1.25x; the same weights as packages/ai-proxy call.ts). */
export const countedOf = (s: { input: number; output: number; cacheRead: number; cacheWrite: number }) =>
  weightedTokens({ inputT: s.input, outputT: s.output, cacheReadT: s.cacheRead, cacheWriteT: s.cacheWrite });

export type Split = { input: number; output: number; cacheRead: number; cacheWrite: number; total: number };

const ZERO = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const withTotal = (s: Omit<Split, "total">): Split => ({ ...s, total: s.input + s.output + s.cacheRead + s.cacheWrite });

type Raw = { input: string; output: string; cache_read: string; cache_write: string };
const fromRaw = (r: Raw): Split =>
  withTotal({ input: Number(r.input), output: Number(r.output), cacheRead: Number(r.cache_read), cacheWrite: Number(r.cache_write) });

const SUMS = sql.raw(`
  coalesce(sum(u.input_t), 0)::bigint as input, coalesce(sum(u.output_t), 0)::bigint as output,
  coalesce(sum(u.cache_read_t), 0)::bigint as cache_read, coalesce(sum(u.cache_write_t), 0)::bigint as cache_write`);

export async function monthSummary(tx: Tx, userId: string) {
  const [u] = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, userId)).limit(1);
  const [s] = await tx
    .select({
      input: sumOf(aiUsage.inputT),
      output: sumOf(aiUsage.outputT),
      cacheRead: sumOf(aiUsage.cacheReadT),
      cacheWrite: sumOf(aiUsage.cacheWriteT),
    })
    .from(aiUsage)
    .where(sql`${aiUsage.createdAt} >= ${MONTH_START}`);
  const split = withTotal(s ?? ZERO);
  return { ...split, counted: countedOf(split), limit: u?.settings.monthlyTokenLimit ?? 2_000_000, warnPct: u?.settings.alertPct ?? 80 };
}

/** All time, the AI calls of one subagent's runs (History page, loop 9.9). */
export async function subagentUsage(tx: Tx, subagentId: string): Promise<Split> {
  const [s] = await tx
    .select({
      input: sumOf(aiUsage.inputT),
      output: sumOf(aiUsage.outputT),
      cacheRead: sumOf(aiUsage.cacheReadT),
      cacheWrite: sumOf(aiUsage.cacheWriteT),
    })
    .from(aiUsage)
    .innerJoin(runs, eq(runs.id, aiUsage.runId))
    .innerJoin(skills, eq(skills.id, runs.skillId))
    .where(eq(skills.subagentId, subagentId));
  return withTotal(s ?? ZERO);
}

/** All time, per work session (title, run count, tokens). Calls with no session come last as one row with a null id. */
export async function perSession(tx: Tx) {
  const { rows } = await tx.execute<Raw & { id: string | null; title: string | null; runs: number }>(sql`
    select w.id, w.title, (select count(*)::int from runs r where r.session_id = w.id) as runs, ${SUMS}
    from ai_usage u left join work_sessions w on w.id = u.session_id
    group by w.id, w.title
    order by (w.id is null), max(u.created_at) desc
    limit 200`);
  const idle = await tx.execute<{ id: string; title: string; runs: number }>(sql`
    select w.id, w.title, (select count(*)::int from runs r where r.session_id = w.id) as runs
    from work_sessions w where not exists (select 1 from ai_usage u where u.session_id = w.id)
    order by w.created_at desc limit 50`);
  return [
    ...rows.map((r) => ({ id: r.id, title: r.title, runs: r.runs ?? 0, ...fromRaw(r) })),
    ...idle.rows.map((r) => ({ id: r.id as string | null, title: r.title as string | null, runs: r.runs, ...withTotal(ZERO) })),
  ];
}

/** Latest 100 runs with the tokens of their AI calls. A training run has no soldier yet: it shows its order. */
export async function perRun(tx: Tx) {
  const { rows } = await tx.execute<Raw & {
    id: string; status: RunStatus; mode: string; started_at: string | null; created_at: string;
    goal: string | null; subagent: string | null; session: string;
  }>(sql`
    select r.id, r.status, r.mode, r.started_at, r.created_at, r.goal, s.name as subagent, w.title as session, ${SUMS}
    from runs r
    join work_sessions w on w.id = r.session_id
    left join skills k on k.id = r.skill_id
    left join subagents s on s.id = k.subagent_id
    left join ai_usage u on u.run_id = r.id
    group by r.id, s.name, w.title
    order by r.created_at desc
    limit 100`);
  return rows.map((r) => ({
    id: r.id, status: r.status, mode: r.mode, goal: r.goal, subagent: r.subagent, session: r.session,
    when: new Date(r.started_at ?? r.created_at), ...fromRaw(r),
  }));
}

/** All time, per soldier (subagent). Training runs that have no soldier yet are one row with a null id. */
export async function perSubagent(tx: Tx) {
  const { rows } = await tx.execute<Raw & { id: string | null; subagent: string | null; agent: string | null; runs: number }>(sql`
    select s.id, s.name as subagent, a.name as agent, count(distinct r.id)::int as runs, ${SUMS}
    from runs r
    left join skills k on k.id = r.skill_id
    left join subagents s on s.id = k.subagent_id
    left join agents a on a.id = s.agent_id
    left join ai_usage u on u.run_id = r.id
    group by s.id, s.name, a.name
    order by (s.id is null), sum(u.input_t + u.output_t + u.cache_read_t + u.cache_write_t) desc nulls last, s.name`);
  return rows.map((r) => ({ id: r.id, subagent: r.subagent, agent: r.agent, runs: r.runs, ...fromRaw(r) }));
}
