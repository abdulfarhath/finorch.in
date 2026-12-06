/**
 * CORE2-0 bench: small read-only checks on the bench database (owner role; never used by the app).
 */
import { sql } from "@orchesh/db";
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

/** The subagent of a skill version. */
export async function subagentOf(w: World, skillId: string): Promise<{ id: string; agentId: string; name: string }> {
  const [r] = await q<{ id: string; agent_id: string; name: string }>(w, `select s.id, s.agent_id, s.name from skills k join subagents s on s.id = k.subagent_id where k.id = '${skillId.replace(/[^0-9a-f-]/g, "")}'`);
  if (!r) throw new Error(`bench: no subagent for skill ${skillId}`);
  return { id: r.id, agentId: r.agent_id, name: r.name };
}
