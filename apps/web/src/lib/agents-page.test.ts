/**
 * loop 9.3: the Agents page loader gives, per agent, the subagent count, the running and waiting-on-you chip
 * numbers and the activity line, and the page totals. No database: a pg-proxy fake applies owner_only
 * (`user_id = app.user_id`) to every row, so a user never counts another user's runs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/pg-proxy";
import { withUser, type Db } from "@orchesh/db";
import { loadAgentsPage } from "./agents-page";

const A = "0190a000-0000-7000-8000-0000000000a1";
const B = "0190a000-0000-7000-8000-0000000000b1";
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, "0")}`;

type Row = Record<string, unknown>;
const agentRows: Row[] = [
  { id: id(1), user_id: A, name: "GST", slug: "gst" },
  { id: id(2), user_id: A, name: "HR", slug: "hr" },
  { id: id(3), user_id: B, name: "Other", slug: "gst" },
];
const subRows: Row[] = [
  { id: id(11), user_id: A, agent_id: id(1), name: "LUT renewal" },
  { id: id(12), user_id: A, agent_id: id(1), name: "GSTR-1" },
  { id: id(13), user_id: A, agent_id: id(2), name: "EPF return" },
  { id: id(14), user_id: B, agent_id: id(3), name: "B's one" },
];
const runRows: Row[] = [
  { user_id: A, status: "running", updated_at: "2026-11-30 10:00:00+00", subagent_id: id(11) },
  { user_id: A, status: "queued", updated_at: "2026-11-30 09:00:00+00", subagent_id: id(12) },
  { user_id: A, status: "waiting_human", updated_at: "2026-11-30 08:00:00+00", subagent_id: id(12) },
  { user_id: A, status: "done", updated_at: "2026-11-11 08:00:00+00", subagent_id: id(13) },
  { user_id: B, status: "running", updated_at: "2026-11-30 10:00:00+00", subagent_id: id(14) },
  { user_id: B, status: "waiting_human", updated_at: "2026-11-30 10:00:00+00", subagent_id: id(14) },
];

function fakeDb() {
  let me: string | null = null;
  const mine = (r: Row) => r.user_id === me;
  const db = drizzle(async (sql, params) => {
    const q = sql.toLowerCase();
    if (/^(begin|commit|rollback)/.test(q)) return { rows: [] };
    if (q.includes("set_config('app.user_id'")) { me = params[0] as string; return { rows: [] }; }
    if (q.includes(`from "runs"`)) {
      return {
        rows: runRows.filter(mine).map((r) => {
          const s = subRows.find((x) => x.id === r.subagent_id)!;
          return [r.status, r.updated_at, s.agent_id, s.name];
        }),
      };
    }
    if (q.includes(`from "subagents"`)) return { rows: subRows.filter(mine).map((s) => [s.id, s.agent_id, s.name]) };
    if (q.includes(`from "agents"`)) return { rows: agentRows.filter(mine).map((a) => [a.id, a.name, a.slug]) };
    throw new Error(`unexpected query: ${sql}`);
  });
  return { transaction: (fn: (tx: typeof db) => Promise<unknown>) => { me = null; return fn(db); } } as unknown as Db;
}

test("page loader gives counts and chip numbers for a seeded user", async () => {
  const page = await withUser(fakeDb(), A, (tx) => loadAgentsPage(tx));
  assert.deepEqual(page.totals, { running: 2, waiting: 1 });
  assert.equal(page.agents.length, 2);

  const [gst, hr] = page.agents;
  assert.equal(gst!.name, "GST");
  assert.equal(gst!.code, "A1");
  assert.deepEqual(gst!.subagentNames, ["LUT renewal", "GSTR-1"]);
  assert.deepEqual(gst!.skillList, [{ id: id(11), name: "LUT renewal" }, { id: id(12), name: "GSTR-1" }]);
  assert.equal(gst!.slug, "gst");
  assert.equal(gst!.palette, "gst");
  assert.equal(gst!.subagents, 2);
  assert.equal(gst!.running, 2);
  assert.equal(gst!.waiting, 1);
  assert.deepEqual(gst!.activity, { state: "working", subagent: "LUT renewal", at: null });

  assert.equal(hr!.palette, "hr");
  assert.equal(hr!.code, "A2");
  assert.equal(hr!.subagents, 1);
  assert.equal(hr!.running, 0);
  assert.equal(hr!.waiting, 0);
  assert.equal(hr!.activity.state, "idle");
  assert.equal(hr!.activity.at?.toISOString(), "2026-11-11T08:00:00.000Z");
});

test("another user's runs never count", async () => {
  const page = await withUser(fakeDb(), B, (tx) => loadAgentsPage(tx));
  assert.deepEqual(page.totals, { running: 1, waiting: 1 });
  assert.deepEqual(page.agents.map((a) => [a.name, a.subagents]), [["Other", 1]]);
});
