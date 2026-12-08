// R8 for feature #7: a recipe with an extract step is written, hashed, signed and loaded back verified.
import "../../bench/harness/env";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { agents, approveAndSign, loadVerifiedSkill, sql, subagents, uuidv7, withUser, writeSkillVersion } from "@orchesh/db";
import type { ExtractionMap, Recipe } from "@orchesh/shared";
import { benchDb } from "../../bench/harness/db";

const map: ExtractionMap = {
  v: 1, source: { kind: "table", headers: ["Invoice No", "Amount"], index: 0 },
  columns: [{ header: "Invoice No", field: "invoice_no", type: "id" }, { header: "Amount", field: "amount", type: "money" }],
  pagination: { next: { role: "button", label: "Next page" }, max_pages: 20 }, format: "xlsx",
};
const recipe = {
  name: "invoices", domains: ["invoices.test"], questions: [],
  steps: [{ id: "s01", intent: "pull the invoice table", page: "p1", extract: { map }, by: "ai", kind: "extract" }],
} as unknown as Recipe;

let dbRef: Awaited<ReturnType<typeof benchDb>> | undefined;
after(async () => { await dbRef?.close(); });

test("an extract step recipe passes write -> sign -> loadVerifiedSkill with its map intact", async () => {
  dbRef = await benchDb();
  const { owner, app } = dbRef;
  const uid = uuidv7();
  await owner.execute(sql`insert into users (id, email, name, email_verified) values (${uid}, ${`u-${uid}@bench.test`}, 'T', true)`);
  const [a] = await owner.insert(agents).values({ userId: uid, name: "A", slug: "a", colour: "blue", icon: "x", keywords: [] }).returning({ id: agents.id });
  const [sub] = await owner.insert(subagents).values({ userId: uid, agentId: a!.id, name: "inv", slug: "inv" }).returning({ id: subagents.id });
  const loaded = await withUser(app, uid, async (tx) => {
    const v = await writeSkillVersion(tx, { userId: uid, subagentId: sub!.id, files: { "recipe.json": recipe, "fieldmap.json": {}, "gates.json": [] } });
    await approveAndSign(tx, { skillId: v.id, userId: uid });
    return loadVerifiedSkill(tx, v.id);
  });
  assert.equal(loaded.skill.status, "approved");
  assert.deepEqual(loaded.recipe.steps[0]!.extract!.map, map);
});
