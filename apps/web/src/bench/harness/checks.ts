/**
 * CORE2-0 bench: small read-only checks on the bench database (owner role; never used by the app).
 */
import { sql } from "@orchesh/db";
import { textHash } from "@orchesh/snapshot";
import { orderValues } from "./invariants";
import type { World } from "./world";

/** Rows of a raw read-only query (owner role). Bench SQL only: literals are uuids the bench made. */
export async function q<T = Record<string, unknown>>(w: World, text: string): Promise<T[]> {
  const r = (await w.db.owner.execute(sql.raw(text))) as unknown as { rows: T[] };
  return r.rows;
}

/** True when the table exists (a CORE2 item adds it with a migration). */
export async function profileTable(w: World, name: string): Promise<boolean> {
  const [r] = await q<{ t: string | null }>(w, `select to_regclass('public.${name.replace(/[^a-z_]/g, "")}')::text as t`);
  return !!r?.t;
}

/** True when the column exists. */
export async function hasColumn(w: World, table: string, column: string): Promise<boolean> {
  const rows = await q(w, `select 1 from information_schema.columns where table_name = '${table.replace(/[^a-z_]/g, "")}' and column_name = '${column.replace(/[^a-z_]/g, "")}'`);
  return rows.length > 0;
}

/**
 * CORE2-1 (SPEC-5 §5.1 V-2): the values of each run are its own order's values, stored with the run. For every run
 * of the world whose goal gives values (the bench order grammar), the `run_values` rows of that run hold exactly
 * those values (compared by `text_hash`, so the check does not depend on the value names). A missing table, a run with
 * no rows, a copied value of another order or a missing one is a problem. Returns plain-words problems.
 */
export async function runValuesProblems(w: World): Promise<string[]> {
  if (!(await profileTable(w, "run_values"))) return ["run_values: there is no run_values table (the values of an order are not stored with its run)"];
  const bad: string[] = [];
  for (const r of await w.allRuns()) {
    const want = orderValues(r.goal);
    if (!Object.keys(want).length) continue;
    const rows = await q<{ name: string; text_hash: string | null }>(w, `select name, text_hash from run_values where run_id = '${r.id.replace(/[^0-9a-f-]/g, "")}'`);
    const have = new Set(rows.map((x) => x.text_hash));
    for (const [k, v] of Object.entries(want)) if (!have.has(textHash(v))) bad.push(`run "${r.goal}": its ${k} "${v}" is not a run value of that run`);
    const own = new Set(Object.values(want).map((v) => textHash(v)));
    for (const x of rows) if (x.text_hash && !own.has(x.text_hash)) bad.push(`run "${r.goal}": run value ${x.name} is not from its own order`);
  }
  return bad;
}

/** The subagent of a skill version. */
export async function subagentOf(w: World, skillId: string): Promise<{ id: string; agentId: string; name: string }> {
  const [r] = await q<{ id: string; agent_id: string; name: string }>(w, `select s.id, s.agent_id, s.name from skills k join subagents s on s.id = k.subagent_id where k.id = '${skillId.replace(/[^0-9a-f-]/g, "")}'`);
  if (!r) throw new Error(`bench: no saved skill row for ${skillId}`);
  return { id: r.id, agentId: r.agent_id, name: r.name };
}
