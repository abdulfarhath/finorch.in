/**
 * Lane rules #10 bench: the owner's check rules per skill ("at the end, confirm <text> appears"). Free mode is OFF.
 * Rows (each fails without its fix):
 *   check-rule-blocks-done      - a rule the last page does not show: the run is not done, the card names the missing item.
 *   check-rule-passes-done      - a rule the last page shows: done with the normal result card.
 *   rules-signed-with-version   - saved rules are in the next version's rules.json, covered by hash + signature; tampering
 *                                 them fails the integrity check; a later version written without rules.json inherits them.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { eq, loadVerifiedSkill, skills, SkillIntegrityError, withUser, writeSkillVersion, approveAndSign, auditLog, runTrail } from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";
import { appDb } from "@/lib/db";
import { saveRules } from "@/lib/save-rules";
import { approveSend, lastCard, lastRun, savedSubagent, waOrder } from "../harness/flows";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";

async function learn(w: World) {
  await waOrder(w, WA, { save: "Chat message sending" });
  return savedSubagent(w);
}

const rows = (check: { text: string; role?: string }[]) => ({ failure: [], check });
const save = (w: World, subagentId: string, r: ReturnType<typeof rows>) =>
  w.as(() => withUser(appDb(), w.user.id, (tx) => saveRules(tx, w.user.id, { subagentId, rows: r })));

async function replay(w: World, subagentId: string) {
  await w.human.newChat();
  await w.human.say(WA);
  const known = [...(await w.human.cards())].reverse().find((c) => c.data.known)?.data.known as { subagentId: string; taskText: string };
  assert.equal(known.subagentId, subagentId, "the saved skill is offered");
  await w.human.action({ type: "run_start", subagentId, taskText: known.taskText });
  await approveSend(w);
  return lastRun(w);
}

scenario("check-rule-blocks-done", {}, async (w) => {
  const sub = await learn(w);
  await save(w, sub.id, rows([{ text: "Acknowledgement number" }]));
  const r = await replay(w, sub.id);
  assert.equal(r?.mode, "replay");
  assert.notEqual(r?.status, "done", "a missing check never says done");
  assert.equal(r?.status, "failed");
  assert.match(r?.outcome ?? "", /Check failed: 'Acknowledgement number' was not shown/);
  const err = await lastCard(w, "error");
  assert.match(String(err?.data.message), /Check failed: 'Acknowledgement number' was not shown/, "the card lists what was missing");
  const results = (await w.human.cards()).filter((c) => c.t === "result" && c.data.runId === r?.id);
  assert.equal(results.length, 0, "no result card says done for this run");
  const trail = await w.db.owner.select().from(runTrail).where(eq(runTrail.runId, r!.id));
  assert.ok(trail.some((t) => t.action === "CHECK" && t.outcome === "check_failed" && /Acknowledgement number/.test(t.repairNote ?? "")), "the trail shows the failed check");
  const audits = await w.db.owner.select({ target: auditLog.target }).from(auditLog).where(eq(auditLog.action, "run.check_failed"));
  assert.ok(audits.some((a) => a.target?.startsWith(r!.id) && a.target.includes("Acknowledgement number")), "the audit log has the failed check");
});

scenario("check-rule-passes-done", {}, async (w) => {
  const sub = await learn(w);
  await save(w, sub.id, rows([{ text: "Type a message", role: "textbox" }]));
  const r = await replay(w, sub.id);
  assert.equal(r?.status, "done", "the page shows it: done");
  const results = (await w.human.cards()).filter((c) => c.t === "result" && c.data.runId === r?.id);
  assert.equal(results.length, 1, "the normal result card");
  assert.ok(!(await w.human.cards()).some((c) => c.t === "error" && c.data.runId === r?.id), "no error card");
});

scenario("rules-signed-with-version", {}, async (w) => {
  const sub = await learn(w);
  const rule = { text: "Acknowledgement number", role: "text" };
  const saved = await save(w, sub.id, rows([rule]));
  assert.equal(saved.version, 2, "the rules are the next version");
  const live = await w.as(() => withUser(appDb(), w.user.id, (tx) => loadVerifiedSkill(tx, saved.skillId)));
  assert.deepEqual(live.rules?.check.map((c) => c.expect), [rule], "the verified version returns the rules");
  const [row] = await w.db.owner.select().from(skills).where(eq(skills.id, saved.skillId));
  assert.equal(row?.status, "approved");
  assert.ok(row?.kmsSignature, "signed");

  // A later version written without rules.json (a repair) inherits them.
  const v3 = await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const v = await loadVerifiedSkill(tx, saved.skillId);
    const d = await writeSkillVersion(tx, { userId: w.user.id, subagentId: sub.id, files: { "recipe.json": v.recipe, "fieldmap.json": v.fieldmap, "gates.json": v.gates } as never });
    return approveAndSign(tx, { skillId: d.id, userId: w.user.id });
  }));
  const inherited = await w.as(() => withUser(appDb(), w.user.id, (tx) => loadVerifiedSkill(tx, v3.id)));
  assert.deepEqual(inherited.rules?.check.map((c) => c.expect), [rule], "the next version inherits the rules");

  // Tampering the stored rules.json fails the integrity check.
  const key = `u/${w.user.id}/skills/${v3.id}/rules.json`;
  const blobs = blobStoreFromEnv();
  const good = await blobs.get(key);
  await blobs.put(key, Buffer.from(good.toString("utf8").replace("Acknowledgement number", "Anything")), "application/json");
  await assert.rejects(w.as(() => withUser(appDb(), w.user.id, (tx) => loadVerifiedSkill(tx, v3.id))), SkillIntegrityError);
  await blobs.put(key, good, "application/json");
  await w.as(() => withUser(appDb(), w.user.id, (tx) => loadVerifiedSkill(tx, v3.id)));
});
