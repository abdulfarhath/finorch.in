/**
 * loop 4.2: the chat card's [save and sign] (`subagent_save`) signs the draft in one step with the name on the card.
 * No database: a pg-proxy drizzle client answers each query from tiny in-memory rows; signing is faked (no key store).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { getTableColumns } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pg-proxy";
import { skills, subagents, type SkillRow, type Tx } from "@orchesh/db";
import { saveCardResult, saveDraft, SaveRefused, zSave, type SaveDeps } from "./save-subagent";
import { zTemplateAction } from "../components/templates/actions";

const USER = "0190a000-0000-7000-8000-000000000001";
const AGENT = "0190a000-0000-7000-8000-000000000002";
const SUB = "0190a000-0000-7000-8000-000000000003";
const DRAFT = "0190a000-0000-7000-8000-000000000004";

type Row = Record<string, unknown>;
const cols = (t: object) => Object.values(getTableColumns(t as Parameters<typeof getTableColumns>[0])).map((c) => c.name);
const asArray = (names: string[], r: Row) => names.map((n) => r[n] ?? null);

function fakeDb(skillStatus = "draft") {
  const skill: Row = { id: DRAFT, user_id: USER, subagent_id: SUB, version: 1, status: skillStatus, content_hash: "ab".repeat(32) };
  const sub: Row = { id: SUB, user_id: USER, agent_id: AGENT, name: "draft name", slug: "draft-name" };
  const updates: unknown[][] = [];
  const db = drizzle(async (sql, params) => {
    const q = sql.toLowerCase();
    if (/^(begin|commit|rollback)/.test(q)) return { rows: [] };
    if (q.includes(`insert into "audit_log"`)) return { rows: [] };
    if (q.startsWith(`select "id", "status" from "skills"`)) return { rows: [[skill.id, skill.status]] };
    if (q.includes(`from "skills"`)) return { rows: params[0] === DRAFT ? [asArray(cols(skills), skill)] : [] };
    if (q.includes(`from "subagents"`)) return { rows: [asArray(cols(subagents), sub)] };
    if (q.startsWith(`select "id" from "agents"`)) return { rows: params[0] === AGENT ? [[AGENT]] : [] };
    if (q.includes(`update "subagents"`)) { updates.push(params); return { rows: [] }; }
    throw new Error(`unexpected query: ${sql}`);
  });
  const deps: SaveDeps = {
    files: (async () => ({ recipe: { name: "x" } })) as unknown as SaveDeps["files"],
    sign: async (_tx, input) => {
      skill.status = "approved";
      return { id: input.skillId, version: 1, status: "approved", contentHash: skill.content_hash } as SkillRow;
    },
  };
  return { db: db as unknown as Tx, skill, updates, deps };
}

const input = { draftSkillId: DRAFT, name: "GST filing", place: { kind: "agent" as const, agentId: AGENT } };

test("subagent_save on a draft gives an approved skill and no redirect", async () => {
  const f = fakeDb();
  const saved = await saveDraft(f.db, USER, input, f.deps);
  assert.equal(saved.status, "approved");
  assert.equal(f.skill.status, "approved");
  assert.ok(f.updates[0]?.includes("GST filing"), "the name on the card is saved");
  const res = saveCardResult(saved, input.name);
  assert.equal("redirect" in res, false);
  assert.match(res.status ?? "", /GST filing/);
});

test("a skill that is not a draft is refused and not signed again", async () => {
  const f = fakeDb("approved");
  await assert.rejects(saveDraft(f.db, USER, input, f.deps), (e) => e instanceof SaveRefused);
  assert.equal(f.updates.length, 0);
});

test("H1: the client cannot name a skill to update (no `update` place): the one update path is lane/fixg's, with server checks", () => {
  const base = { draftSkillId: DRAFT, name: "Chat message sending" };
  assert.equal(zSave.safeParse({ ...base, place: { kind: "update", subagentId: SUB } }).success, false, "the save intent refuses it");
  assert.equal(zTemplateAction.safeParse({ type: "subagent_save", ...base, place: { kind: "update", subagentId: SUB } }).success, false, "the card action refuses it");
  assert.equal(zSave.safeParse({ ...base, place: { kind: "new", name: "Chat message sending" } }).success, true);
});
