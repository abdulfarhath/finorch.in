/**
 * loop 9.2: the saved list on Home holds only the caller's subagents with an approved, signed skill.
 * No database: a pg-proxy fake applies owner_only (`user_id = app.user_id`) to every row, and applies the skill
 * filters only when the query asks for them, so a loader that forgot one would show a draft and fail here.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/pg-proxy";
import { withUser, type Db } from "@orchesh/db";
import { loadSavedSubagents } from "./saved-subagents";

const A = "0190a000-0000-7000-8000-0000000000a1";
const B = "0190a000-0000-7000-8000-0000000000b1";
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, "0")}`;

type Row = Record<string, unknown>;
const agentRows: Row[] = [
  { id: id(1), user_id: A, name: "GST", slug: "gst" },
  { id: id(2), user_id: B, name: "Other GST", slug: "gst" },
];
const subRows: Row[] = [
  { id: id(11), user_id: A, agent_id: id(1), name: "LUT renewal" },
  { id: id(12), user_id: A, agent_id: id(1), name: "Draft only" },
  { id: id(13), user_id: A, agent_id: id(1), name: "Approved, not signed" },
  { id: id(14), user_id: B, agent_id: id(2), name: "B's saved one" },
];
const skillRows: Row[] = [
  { id: id(21), user_id: A, subagent_id: id(11), status: "approved", approved_at: "2026-11-01", kms_signature: "sig" },
  { id: id(22), user_id: A, subagent_id: id(12), status: "draft", approved_at: null, kms_signature: null },
  { id: id(23), user_id: A, subagent_id: id(13), status: "approved", approved_at: "2026-11-01", kms_signature: null },
  { id: id(24), user_id: B, subagent_id: id(14), status: "approved", approved_at: "2026-11-01", kms_signature: "sig" },
];

function fakeDb() {
  let me: string | null = null;
  const mine = (r: Row) => r.user_id === me;
  const db = drizzle(async (sql, params) => {
    const q = sql.toLowerCase();
    if (/^(begin|commit|rollback)/.test(q)) return { rows: [] };
    if (q.includes("set_config('app.user_id'")) { me = params[0] as string; return { rows: [] }; }
    if (q.startsWith(`select "subagents"."id"`) && q.includes(`from "skills"`)) {
      const wantsApproved = /"skills"\."status" = \$\d/.test(q) && params.includes("approved");
      const wantsApprovedAt = q.includes(`"skills"."approved_at" is not null`);
      const wantsSigned = q.includes(`"skills"."kms_signature" is not null`);
      const out = new Map<string, unknown[]>();
      for (const k of skillRows.filter(mine)) {
        if (wantsApproved && k.status !== "approved") continue;
        if (wantsApprovedAt && !k.approved_at) continue;
        if (wantsSigned && !k.kms_signature) continue;
        const s = subRows.filter(mine).find((x) => x.id === k.subagent_id);
        const a = s && agentRows.filter(mine).find((x) => x.id === s.agent_id);
        if (s && a) out.set(s.id as string, [s.id, s.agent_id, s.name, a.name, null]);
      }
      return { rows: [...out.values()] };
    }
    if (q.startsWith(`select "id", "slug" from "agents"`)) return { rows: agentRows.filter(mine).map((a) => [a.id, a.slug]) };
    throw new Error(`unexpected query: ${sql}`);
  });
  return { transaction: (fn: (tx: typeof db) => Promise<unknown>) => { me = null; return fn(db); } } as unknown as Db;
}

test("loader returns only approved subagents of the user", async () => {
  const db = fakeDb();
  const asA = await withUser(db, A, (tx) => loadSavedSubagents(tx));
  assert.deepEqual(asA.map((s) => s.name), ["LUT renewal"]);
  assert.equal(asA[0]!.agentName, "GST");
  assert.equal(asA[0]!.palette, "gst");
  const asB = await withUser(db, B, (tx) => loadSavedSubagents(tx));
  assert.deepEqual(asB.map((s) => s.name), ["B's saved one"]);
});
