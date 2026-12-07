/**
 * EXT (lane X) bench: an order that asks for MORE than a saved skill does is offered as an extend card (it never starts a run by
 * itself); the press learns only the extra on top of the skill; one Yes covers N sends (the cover flag is a boolean); the end card
 * shows what changed (labels only) and update / new / none write once. Rows (each fails without its fix, see the commit message):
 *   same-task-replays, ten-times-shows-the-extend-card, a-bad-fit-falls-back-to-same, an-unrelated-order-learns,
 *   extend-start-over-the-cap-refuses-before-any-model-call, a-closed-extend-card-refuses-a-second-press,
 *   the-cover-flag-reaches-the-cover-check, the-end-card-shows-labels-only, finish-update / new / none, a-second-press-refuses.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { aiUsage, and, approveAndSign, eq, runValues, loadVerifiedSkill, messages, skills, subagents, sql, withUser, writeSkillVersion } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { catchUpExtendCards, extendResultCard, postExtendResult } from "@/lib/extend-end";
import { world } from "../harness/world";
import { brainPolicy, intentReply } from "../harness/brain-policy";
import { tagOf } from "../harness/model";
import { grantCover } from "@/lib/engine/cover";
import { finishExtendFlow } from "@/lib/extend-flow";
import { waOrder, savedSubagent } from "../harness/flows";
import { routeSkillPolicy } from "../harness/brain-policy";
import { tick } from "../harness/browser";
import { scenario } from "../harness/scenario";
import type { ModelRequest } from "../harness/model";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";

/** What the router model says for the order: today's policy (the skill, the site, the actions) plus how the order fits it. */
const fitting = (more: Record<string, unknown>) => (req: ModelRequest) => ({ ...(routeSkillPolicy(req) as object), ...more });
const asks = (more: Record<string, unknown>) => ({ route_skill: fitting(more) });

const learn = async (w: World) => {
  await waOrder(w, WA, { save: "message a contact" });
  return savedSubagent(w);
};
const extendCardOf = async (w: World) => [...(await w.human.cards())].reverse().find((c) => c.data.extend);
const modelCalls = (w: World) => w.model.log.length;
const usageRows = async (w: World) => (await w.db.owner.select({ id: aiUsage.id }).from(aiUsage).where(eq(aiUsage.userId, w.user.id))).length;
const sentCount = (w: World) => w.sent().length;
const bindOf = async (w: World, runId: string) => (await w.db.owner.select({ b: runValues.bindHash }).from(runValues).where(and(eq(runValues.runId, runId), eq(runValues.name, "session.repeat_count"))))[0]?.b;

/** The whole flow as the owner does it: the order, [Use skill + learn the extra], the values are right. Returns the run id. */
async function extendViaCard(w: World, sub: { id: string }, count?: number): Promise<string> {
  w.model.use(asks(count ? { fit: "extends", extra: ["repeat"], repeat_count: count } : { fit: "extends", extra: ["add_step"] }));
  await w.human.say(WA);
  await w.human.action({ type: "extend_start", subagentId: sub.id });
  const id = (await w.allRuns()).at(-1)!.id;
  await w.human.say("yes"); // the values are right (the field review)
  if (!count) {
    await w.human.yes();
    return id;
  }
  const one = await w.human.button("one at a time"); // the loop card: its plain gate id
  assert.ok(one, "the loop card is asked");
  for (let i = 0; i < count; i++) w.human.goAheads.push(tick());
  await w.human.action({ type: "approve_click", runId: id, gateId: String(one!.action.gateId), cover: true });
  return id;
}

scenario("same-task-replays", {}, async (w) => {
  const sub = await learn(w);
  const runs0 = (await w.allRuns()).length;
  await w.human.say(WA); // the router's answer has no fit (as before): same
  const runs = await w.allRuns();
  assert.equal(runs.length, runs0 + 1, "one new run");
  assert.equal(runs.at(-1)!.mode, "replay", "the saved skill is replayed");
  assert.equal(await extendCardOf(w), undefined, "no extend card");
  assert.ok(sub.id);
});

scenario("ten-times-shows-the-extend-card", {}, async (w) => {
  const sub = await learn(w);
  const runs0 = (await w.allRuns()).length;
  const starts0 = w.human.starts.length;
  w.model.use(asks({ fit: "extends", extra: ["repeat"], repeat_count: 10 }));
  await w.human.say("message chinnu saying hi 10 times on whatsapp");
  assert.equal((await w.allRuns()).length, runs0, "no run before the press");
  assert.equal(w.human.starts.length, starts0, "the extension was not started");
  const card = await extendCardOf(w);
  assert.ok(card, "the extend card is shown");
  const e = card!.data.extend as { subagentId: string; repeatCount?: number; extra: string[]; startUrl?: string };
  assert.equal(e.subagentId, sub.id);
  assert.equal(e.repeatCount, 10);
  assert.deepEqual(e.extra, ["repeat"]);
  assert.equal(e.startUrl, "https://whatsapp.test/", "the skill's start page rides on the card");
  assert.match(String(card!.data.markdown), /I know \*\*.+\*\*\. Your order asks for more: do it 10 times\./);
  assert.equal((await w.human.cards()).filter((c) => c.data.known).length, 0, "not the plain known card");
});

scenario("ten-times-in-a-new-chat-shows-the-extend-card", {}, async (w) => {
  const sub = await learn(w);
  await w.human.newChat();
  const runs0 = (await w.allRuns()).length;
  w.model.use(asks({ fit: "extends", extra: ["repeat"], repeat_count: 10 }));
  await w.human.say(WA);
  assert.equal((await w.allRuns()).length, runs0, "no run before the press");
  const card = await extendCardOf(w);
  assert.equal((card?.data.extend as { subagentId?: string } | undefined)?.subagentId, sub.id);
});

scenario("a-bad-fit-falls-back-to-same", {}, async (w) => {
  await learn(w);
  const runs0 = (await w.allRuns()).length;
  w.model.use(asks({ fit: "maybe-more", extra: "everything", repeat_count: "ten" }));
  await w.human.say(WA);
  assert.equal(await extendCardOf(w), undefined, "no extend card for an answer code cannot read");
  const runs = await w.allRuns();
  assert.equal(runs.length, runs0 + 1);
  assert.equal(runs.at(-1)!.mode, "replay", "as today: the saved skill replays");
});

scenario("an-unrelated-order-learns", {}, async (w) => {
  await learn(w);
  const runs0 = (await w.allRuns()).length;
  w.model.use(asks({ fit: "unrelated" }));
  await w.human.say(WA);
  assert.equal(await extendCardOf(w), undefined);
  assert.equal((await w.human.cards()).filter((c) => c.data.known).length, 0, "no offer of the skill either");
  const runs = await w.allRuns();
  assert.equal(runs.length, runs0 + 1);
  assert.equal(runs.at(-1)!.mode, "training", "the order is learned");
});

scenario("extend-start-over-the-cap-refuses-before-any-model-call", {}, async (w) => {
  const sub = await learn(w);
  w.model.use(asks({ fit: "extends", extra: ["repeat"], repeat_count: 10 }));
  await w.human.say(WA);
  // The stored card is changed behind the app's back (a card with 25): the press checks the stored number again.
  await w.db.owner.update(messages).set({ card: sql`jsonb_set(${messages.card}, '{data,extend,repeatCount}', '25')` }).where(sql`${messages.card}->'data'->'extend' is not null`);
  const runs0 = (await w.allRuns()).length;
  const calls0 = modelCalls(w);
  const rows0 = await usageRows(w);
  const r = await w.human.action({ type: "extend_start", subagentId: sub.id });
  assert.match(String(r.error), /1 to 20/, "the refusal says the range");
  assert.equal((await w.allRuns()).length, runs0, "no run");
  assert.equal(modelCalls(w), calls0, "no model call before the refusal");
  assert.equal(await usageRows(w), rows0, "no ai_usage row was written or rolled back");
  assert.equal(rows0, calls0, "I10: one row per request");
});

scenario("a-closed-extend-card-refuses-a-second-press", {}, async (w) => {
  const sub = await learn(w);
  w.model.use(asks({ fit: "extends", extra: ["repeat"], repeat_count: 3 }));
  await w.human.say(WA);
  await w.human.action({ type: "extend_start", subagentId: sub.id });
  const runs1 = (await w.allRuns()).length;
  assert.equal(((await extendCardOf(w))!.data.extend as { closed?: boolean }).closed, true, "a run started: the offer is closed");
  const r = await w.human.action({ type: "extend_start", subagentId: sub.id });
  assert.ok(r.error, "the second press is refused");
  assert.equal((await w.allRuns()).length, runs1, "no second run");
  const run = (await w.allRuns()).at(-1)!;
  assert.equal(run.mode, "training");
  assert.equal(run.loopState.training!.extend!.repeat?.count, 3, "the saved steps play first and the count is the card's own");
});

scenario("the-cover-flag-reaches-the-cover-check", {}, async (w) => {
  const sub = await learn(w);
  const sent0 = sentCount(w);
  const id = await extendViaCard(w, sub, 3);
  assert.equal(sentCount(w) - sent0, 3, "one Yes with cover: true sent three");
  assert.equal((await w.allRuns()).find((r) => r.id === id)!.status, "done");
});

/** Without the flag the same click covers one send only (the second asks again). */
scenario("no-cover-flag-asks-each-send", {}, async (w) => {
  const sub = await learn(w);
  const sent0 = sentCount(w);
  w.model.use(asks({ fit: "extends", extra: ["repeat"], repeat_count: 3 }));
  await w.human.say(WA);
  await w.human.action({ type: "extend_start", subagentId: sub.id });
  const id = (await w.allRuns()).at(-1)!.id;
  await w.human.say("yes");
  const one = (await w.human.button("one at a time"))!;
  const bad = await w.human.action({ type: "approve_click", runId: id, gateId: `${String(one.action.gateId)}~all`, cover: false });
  assert.ok(bad.error, "an old marked gate id is no gate of this run: refused, never a cover");
  assert.equal(sentCount(w) - sent0, 0, "nothing was sent");
  w.human.goAheads.push(tick());
  await w.human.action({ type: "approve_click", runId: id, gateId: String(one.action.gateId) });
  assert.equal(sentCount(w) - sent0, 1, "no cover: one send, the next is asked");
});

const endCardOf = async (w: World) => [...(await w.human.cards())].reverse().find((c) => c.data.extendResult);
const versions = async (w: World, subagentId: string) => (await w.db.owner.select().from(skills).where(eq(skills.subagentId, subagentId))).length;

scenario("the-end-card-shows-labels-only", {}, async (w) => {
  const sub = await learn(w);
  await extendViaCard(w, sub);
  const card = await endCardOf(w);
  assert.ok(card, "the end card is posted when the extend run is done");
  const text = JSON.stringify(card);
  assert.ok(!/chinnu/i.test(text), "no contact value");
  assert.ok(!/session\./.test(text) && !text.includes("{contact}"), "no value name, no template");
  assert.ok(!/"hi"/.test(text), "no message value");
  const e = card!.data.extendResult as { rows: { op: string }[]; def: string; kept: number };
  assert.ok(e.kept >= 1 && Array.isArray(e.rows) && ["update", "new"].includes(e.def));
  assert.equal(await versions(w, sub.id), 1, "nothing is written before a press");
});

scenario("the-end-card-rows-hold-labels-only", {}, async (w) => {
  const sub = await learn(w);
  const id = await extendViaCard(w, sub);
  // A draft that adds one typed step at the end, aimed at a control named after the contact (a template: {contact}).
  await w.db.owner.delete(messages).where(sql`${messages.card}->'data'->'extendResult' is not null`);
  const [run] = await w.allRuns().then((rs) => rs.filter((r) => r.id === id));
  const ex = run!.loopState.training!.extend!;
  const recipe = ex.draft!.recipe as { steps: Record<string, unknown>[] };
  const typed = recipe.steps.find((s) => s.op === "TYPE" && s.value === "session.message")!;
  const added = { ...typed, id: "s09", intent: "type the note", value: "session.message", target: { ...(typed.target as object), name: "{contact}", label: ["{contact}"] } };
  const draft = { ...ex.draft!, recipe: { ...recipe, steps: [...recipe.steps, added] } };
  await w.db.owner.execute(sql`update runs set loop_state = jsonb_set(loop_state, '{training,extend,draft}', ${JSON.stringify(draft)}::jsonb) where id = ${id}`);
  const made = await w.as(() => withUser(appDb(), w.user.id, (tx) => extendResultCard(tx, id)));
  assert.ok(made, "the card is made from the draft");
  const e = made!.card.data as { extendResult: { rows: { op: string; step: { act: string; value?: string; target?: string } }[]; def: string } };
  assert.deepEqual(e.extendResult.rows.map((r) => [r.op, r.step.act, r.step.value, r.step.target]), [["add", "TYPE", "Message", "Contact"]], "op + value label + target label");
  assert.equal(e.extendResult.def, "update", "a step added at the end only: update is highlighted");
  const text = JSON.stringify(made);
  assert.ok(!/chinnu/i.test(text) && !text.includes("session.") && !text.includes("{contact}") && !/"hi"/.test(text), "no value, no value name, no template");
});

scenario("the-end-card-of-a-loop-highlights-new", {}, async (w) => {
  const sub = await learn(w);
  await extendViaCard(w, sub, 3);
  const e = (await endCardOf(w))!.data.extendResult as { def: string; loop?: true };
  assert.equal(e.loop, true);
  assert.equal(e.def, "new", "a loop is a new task");
});

scenario("finish-update-writes-the-next-version-and-a-second-press-refuses", {}, async (w) => {
  const sub = await learn(w);
  const id = await extendViaCard(w, sub, 3);
  const r = await w.human.action({ type: "extend_finish", runId: id, choice: "update" });
  assert.match(String(r.status), /is updated/);
  assert.equal(await versions(w, sub.id), 2, "the next version of the same skill");
  const again = await w.human.action({ type: "extend_finish", runId: id, choice: "none" });
  assert.match(String(again.error), /already/i, "one choice per run: a plain message");
  assert.equal(await versions(w, sub.id), 2);
  assert.equal(((await endCardOf(w))!.data.extendResult as { decided?: { choice: string } }).decided?.choice, "update", "the card shows the choice");
});

scenario("finish-new-saves-a-new-skill-and-leaves-the-old", {}, async (w) => {
  const sub = await learn(w);
  const subs0 = (await w.db.owner.select().from(subagents).where(eq(subagents.userId, w.user.id))).length;
  const id = await extendViaCard(w, sub, 3);
  const r = await w.human.action({ type: "extend_finish", runId: id, choice: "new", name: "message three times" });
  assert.match(String(r.status), /new skill/);
  assert.equal((await w.db.owner.select().from(subagents).where(eq(subagents.userId, w.user.id))).length, subs0 + 1);
  assert.equal(await versions(w, sub.id), 1, "the old skill is unchanged");
  assert.ok((await w.human.action({ type: "extend_finish", runId: id, choice: "new", name: "again" })).error, "a second press refuses");
  assert.equal((await w.db.owner.select().from(subagents).where(eq(subagents.userId, w.user.id))).length, subs0 + 1);
});

scenario("finish-none-saves-nothing", {}, async (w) => {
  const sub = await learn(w);
  const skills0 = (await w.db.owner.select().from(skills).where(eq(skills.userId, w.user.id))).length;
  const id = await extendViaCard(w, sub, 3);
  const r = await w.human.action({ type: "extend_finish", runId: id, choice: "none" });
  assert.match(String(r.status), /saved nothing/);
  assert.equal((await w.db.owner.select().from(skills).where(eq(skills.userId, w.user.id))).length, skills0);
  assert.ok((await w.human.action({ type: "extend_finish", runId: id, choice: "update" })).error, "a second press refuses");
  assert.equal(await versions(w, sub.id), 1);
});

scenario("finish-before-the-run-is-done-is-a-plain-message", {}, async (w) => {
  const sub = await learn(w);
  w.model.use(asks({ fit: "extends", extra: ["add_step"] }));
  await w.human.say(WA);
  await w.human.action({ type: "extend_start", subagentId: sub.id });
  const id = (await w.allRuns()).at(-1)!.id;
  const r = await w.human.action({ type: "extend_finish", runId: id, choice: "update" });
  assert.match(String(r.error), /not finished/i);
  assert.equal(await versions(w, sub.id), 1);
});

const pressRefused = async (w: World, sub: { id: string }, why: RegExp) => {
  const runs0 = (await w.allRuns()).length;
  const calls0 = modelCalls(w);
  const r = await w.human.action({ type: "extend_start", subagentId: sub.id });
  assert.match(String(r.error), why);
  assert.equal((await w.allRuns()).length, runs0, "no run");
  assert.equal(modelCalls(w), calls0, "no model call before the refusal");
  assert.equal(await usageRows(w), calls0, "I10: no ai_usage row lost");
};

scenario("an-open-card-is-closed-in-the-store-refuses-the-press", {}, async (w) => {
  const sub = await learn(w);
  w.model.use(asks({ fit: "extends", extra: ["repeat"], repeat_count: 3 }));
  await w.human.say(WA);
  await w.db.owner.update(messages).set({ card: sql`jsonb_set(${messages.card}, '{data,extend,closed}', 'true')` }).where(sql`${messages.card}->'data'->'extend' is not null`);
  await pressRefused(w, sub, /old/i);
});

scenario("another-user-cannot-press-the-extend-card-or-its-end-card", {}, async (w) => {
  const sub = await learn(w);
  const id = await extendViaCard(w, sub, 3);
  const b = await world();
  try {
    const runsB = (await b.allRuns()).length;
    assert.ok((await b.human.action({ type: "extend_start", subagentId: sub.id })).error, "B cannot start A's offer");
    assert.equal((await b.allRuns()).length, runsB);
    assert.ok((await b.human.action({ type: "extend_finish", runId: id, choice: "update" })).error, "B cannot finish A's run");
    assert.equal(await versions(w, sub.id), 1, "A's skill is unchanged");
    assert.equal(((await endCardOf(w))!.data.extendResult as { decided?: unknown }).decided, undefined, "A's card is undecided");
  } finally {
    await b.close();
  }
});

/** The skill gets a second live version (a recipe that already repeats, or just another version). */
const newVersion = (w: World, subagentId: string, change?: (r: Record<string, unknown>) => Record<string, unknown>) => w.as(() => withUser(appDb(), w.user.id, async (tx) => {
  const [live] = (await tx.select().from(skills).where(eq(skills.subagentId, subagentId))).sort((a, b) => b.version - a.version);
  const r = await loadVerifiedSkill(tx, live!.id);
  const recipe = change ? change(r.recipe as unknown as Record<string, unknown>) : r.recipe;
  const v = await writeSkillVersion(tx, { userId: w.user.id, subagentId, files: { "recipe.json": recipe, "fieldmap.json": r.fieldmap, "gates.json": r.gates } as never });
  await approveAndSign(tx, { skillId: v.id, userId: w.user.id });
}));
const repeating = (r: Record<string, unknown>) => ({ ...r, repeat: { from: "s03", to: "s04", count: "session.repeat_count" }, params: [...((r.params as object[]) ?? []), { name: "repeat_count", type: "number", required: true }] });

scenario("a-skill-that-already-repeats-gets-no-extend-card", {}, async (w) => {
  const sub = await learn(w);
  await newVersion(w, sub.id, repeating);
  const before = (await w.human.cards()).filter((c) => c.data.extend).length;
  w.model.use(asks({ fit: "extends", extra: ["repeat"], repeat_count: 3 }));
  await w.human.say(WA);
  assert.equal((await w.human.cards()).filter((c) => c.data.extend).length, before, "no extend card: the same path as today");
  assert.equal((await w.allRuns()).at(-1)!.mode, "replay", "the skill replays (it asks how many times)");
});

scenario("a-stale-card-for-a-skill-that-repeats-refuses-before-any-model-call", {}, async (w) => {
  const sub = await learn(w);
  w.model.use(asks({ fit: "extends", extra: ["repeat"], repeat_count: 3 }));
  await w.human.say(WA); // the offer, made while the skill had no loop
  await w.db.owner.update(messages).set({ card: sql`${messages.card} #- '{data,extend,skillId}'` }).where(sql`${messages.card}->'data'->'extend' is not null`); // an old card, with no version on it
  await newVersion(w, sub.id, repeating);
  await pressRefused(w, sub, /already repeats/);
  assert.equal(((await extendCardOf(w))!.data.extend as { closed?: boolean }).closed, true, "the card is closed");
});

scenario("a-card-for-an-old-version-refuses-the-press", {}, async (w) => {
  const sub = await learn(w);
  w.model.use(asks({ fit: "extends", extra: ["add_step"] }));
  await w.human.say(WA);
  assert.ok(((await extendCardOf(w))!.data.extend as { skillId?: string }).skillId, "the card holds the live version");
  await newVersion(w, sub.id); // another version of the skill after the offer
  await pressRefused(w, sub, /changed since I offered/);
  assert.equal(((await extendCardOf(w))!.data.extend as { closed?: boolean }).closed, true);
});

scenario("the-end-card-is-posted-once-even-when-two-posts_race", {}, async (w) => {
  const sub = await learn(w);
  const id = await extendViaCard(w, sub, 3);
  await w.db.owner.delete(messages).where(sql`${messages.card}->'data'->'extendResult' is not null`);
  await Promise.all([postExtendResult(w.user.id, id), postExtendResult(w.user.id, id), postExtendResult(w.user.id, id)]);
  assert.equal((await w.human.cards()).filter((c) => c.data.extendResult).length, 1);
});

scenario("a-restart-catch-up-posts-the-lost-end-card-once", {}, async (w) => {
  const sub = await learn(w);
  const id = await extendViaCard(w, sub, 3);
  await w.db.owner.delete(messages).where(sql`${messages.card}->'data'->'extendResult' is not null`); // the listener's job was lost with the process
  assert.equal((await w.human.cards()).filter((c) => c.data.extendResult).length, 0);
  await catchUpExtendCards();
  await catchUpExtendCards();
  const cards = (await w.human.cards()).filter((c) => c.data.extendResult);
  assert.equal(cards.length, 1, "posted once");
  assert.equal((cards[0]!.data.extendResult as { runId: string }).runId, id);
});

scenario("an-end-card-that-cannot-be-made-says-so-and-keeps-the-draft", {}, async (w) => {
  const sub = await learn(w);
  const id = await extendViaCard(w, sub, 3);
  await w.db.owner.delete(messages).where(sql`${messages.card}->'data'->'extendResult' is not null`);
  await w.db.owner.execute(sql`update runs set loop_state = jsonb_set(loop_state, '{training,extend,draft,recipe}', '{"bad":1}'::jsonb) where id = ${id}`);
  await postExtendResult(w.user.id, id);
  const last = (await w.human.cards()).at(-1)!;
  assert.match(String(last.data.markdown), /could not show the result/i);
  assert.equal((await w.human.cards()).filter((c) => c.data.extendResult).length, 0);
  const run = (await w.allRuns()).find((r) => r.id === id)!;
  assert.ok(run.loopState.training!.extend!.draft, "the draft is kept");
  await catchUpExtendCards();
  assert.equal((await w.human.cards()).filter((c) => /could not show/i.test(String(c.data.markdown))).length, 1, "the catch-up does not post it again");
});

scenario("stop-after-5-sets-the-count-and-ends-the-cover", {}, async (w) => {
  const sub = await learn(w);
  const said = (n: unknown) => (req: ModelRequest) => (/stop after/.test(tagOf(req.text, "message")) ? intentReply(req, { intent: "steer", hint: "stop after", repeat_count: n }) : (brainPolicy()(req) as object));
  w.model.use({ ...asks({ fit: "extends", extra: ["repeat"], repeat_count: 8 }), brain_reply: said(5) });
  await w.human.say(WA);
  await w.human.action({ type: "extend_start", subagentId: sub.id });
  const id = (await w.allRuns()).at(-1)!.id;
  await w.human.say("yes"); // the loop card is asked (8 sends)
  const loop = async () => (await w.allRuns()).find((r) => r.id === id)!.loopState;
  assert.equal((await loop()).training!.extend!.repeat!.count, 8);
  await w.as(() => withUser(appDb(), w.user.id, (tx) => grantCover(tx, id, { stepId: "s04", count: 8, names: ["session.repeat_count"] }))); // a cover is live
  assert.ok((await loop()).cover, "a cover is live");
  const bind8 = await bindOf(w, id);
  await w.human.say("stop after 5");
  assert.equal((await loop()).training!.extend!.repeat!.count, 5, "the loop count is 5");
  assert.equal((await loop()).cover, undefined, "the cover ended: the next Send asks again");
  const bind5 = await bindOf(w, id);
  assert.ok(bind5 && bind5 !== bind8, "the run's own count value changed (it is 5 now)");
  // A number over the cap is dropped (never clamped): the count stays.
  w.model.use({ brain_reply: said(25) });
  await w.human.say("stop after 25");
  assert.equal((await loop()).training!.extend!.repeat!.count, 5);
  assert.equal(await bindOf(w, id), bind5, "and its value too");
});

scenario("the-owner-check-refuses-a-run-that-is-not-the-callers", {}, async (w) => {
  const sub = await learn(w);
  const id = await extendViaCard(w, sub, 3);
  const b = await world();
  try {
    // With the database's own row security out of the way (the owner role), finishExtend itself must refuse the other user.
    const r = await w.db.owner.transaction((tx) => finishExtendFlow(tx as never, id, "update", undefined, b.user.id));
    assert.equal(r.ok, false, "not the caller's run");
    assert.equal(await versions(w, sub.id), 1);
    assert.equal(((await endCardOf(w))!.data.extendResult as { decided?: unknown }).decided, undefined);
  } finally {
    await b.close();
  }
});
