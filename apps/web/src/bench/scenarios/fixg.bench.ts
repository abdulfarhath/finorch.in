/**
 * D-fixg bench (owner's live test, 8 Dec): the brain names only the card that is open; [learn again] relearns that skill and the end of a
 * learning run offers [Update] / [Save as new]; "do it 9 more times" keeps its count (or asks for it); replay and the self-heal wait for
 * the page. Free mode is OFF in every row (the stub of lib/policy.ts). Rows (each fails without its fix):
 *   brain-names-only-the-open-card, brain-sees-the-open-extend-card, spoken-yes-approves-only-an-open-approve-gate,
 *   learn-again-writes-v2-of-the-same-skill, end-of-learning-offers-update-for-same-site-action, update-writes-the-next-version,
 *   do-it-9-more-times-becomes-extend-count-9, more-times-with-no-count-asks-for-it, replay-waits-for-load-before-step-1,
 *   heal-never-on-empty-page.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { and, eq, messages, runs, runValues, skills, subagents, sql } from "@orchesh/db";
import { controllerText, openCardKind } from "@/lib/controller/brain-context";
import { allowedIntents, decide } from "@/lib/controller/table";
import { deriveState, type ControllerFacts } from "@/lib/controller/state";
import { v4Deps, type HealContext } from "@/lib/engine/replay-v4";
import { LOAD_BACKOFF_MS } from "@/lib/engine/guard";
import { world as _w } from "../harness/world";
import { SaveRefused, updateFromDraft } from "@/lib/save-subagent";
import { approveAndSign, loadVerifiedSkill, writeSkillVersion, withUser } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { ytOrder } from "../harness/flows";
import { brainPolicy, intentReply, routeSkillPolicy } from "../harness/brain-policy";
import { approveSend, lastCard, lastRun, savedSubagent, waOrder } from "../harness/flows";
import { scenario } from "../harness/scenario";
import { tagOf } from "../harness/model";
import type { ModelRequest } from "../harness/model";
import type { World } from "../harness/world";
import { Tab } from "../harness/browser";
import { waPage } from "../../../../simulator/src/fixtures/index";

void _w;
const world = _w;
const WA = "message chinnu saying hi on whatsapp";
const MORE = "do it 9 more times";

const run = (status: string, gate?: string): ControllerFacts => ({
  run: { id: "r1", status: status as never, mode: "replay", ...(gate ? { openGate: { id: "g1", kind: gate } } : {}) },
  parkedRunId: null,
});

// ── fix 2: the brain never describes a card that is not on screen ───────────────────────────────

test("brain-names-only-the-open-card", () => {
  const text = (f: ControllerFacts) => { const s = deriveState(f); return controllerText(s, allowedIntents(s)); };
  assert.match(text(run("waiting_human", "SUBMIT")), /Card open now: approve/);
  assert.match(text(run("waiting_human", "PAYMENT")), /Card open now: your_turn/);
  assert.match(text(run("waiting_human", "OTP")), /Card open now: your_turn/);
  assert.match(text(run("ready_to_submit")), /Card open now: field_review/);
  assert.match(text({ run: null, parkedRunId: null }), /Card open now: none\. No card with buttons is open: never say a card or a button is shown/);
  assert.match(text({ run: null, parkedRunId: null, extendOpen: true }), /Card open now: extend/);
  assert.equal(openCardKind(deriveState(run("running"))), "none", "a running task shows no card with buttons");
  const md = readFileSync(new URL("../../../../../prompts/system/brain.md", import.meta.url), "utf8");
  assert.match(md, /Name only that card\. Never say a card or a button is\s+shown/);
  assert.match(md, /Never say that you cannot repeat\s+a task/);
});

test("spoken-yes-approves-only-an-open-approve-gate", () => {
  // The brain picks the intent; code maps it by state. `approve` is a click ONLY at an open SUBMIT gate.
  const yes = { intent: "approve" } as const;
  assert.equal(decide(deriveState(run("waiting_human", "SUBMIT")), yes).kind, "approve_click");
  for (const g of ["PAYMENT", "OTP", "CAPTCHA", "AADHAAR", "DSC", "EVC", "LOGIN", "GSK", "MISSING_DATA", "BLOCKED"]) {
    assert.equal(decide(deriveState(run("waiting_human", g)), yes).kind, "not_allowed", `no approve at a ${g} gate`);
    assert.ok(!allowedIntents(deriveState(run("waiting_human", g))).includes("approve"), `${g}: approve is not in the brain's list`);
  }
  for (const s of ["running", "done", "failed"]) assert.equal(decide(deriveState(run(s)), yes).kind, "not_allowed", `no approve while ${s}`);
  assert.equal(decide(deriveState({ run: null, parkedRunId: null }), yes).kind, "not_allowed", "no approve with no task");
});

scenario("brain-sees-the-open-extend-card", {}, async (w) => {
  await learn(w);
  const controllerOfLast = () => tagOf(w.model.log.filter((r) => r.purpose === "chat").at(-1)!.text, "controller");
  await w.human.say("what did you do?");
  assert.match(controllerOfLast(), /Card open now: none/, "no card is open");
  w.model.use({ route_skill: (req) => ({ ...(routeSkillPolicy(req) as object), fit: "extends", extra: ["repeat"], repeat_count: 9 }) });
  await w.human.say(WA);
  assert.ok(await extendCardOf(w), "the extend card is shown");
  await w.human.say("what does it do?");
  assert.match(controllerOfLast(), /Card open now: extend/, "the brain is told the extend card is open");
});

// ── fix 3: [learn again] relearns THAT skill; the end of a learning run offers an update ─────────

async function learn(w: World) {
  await waOrder(w, WA, { save: "Chat message sending" });
  return savedSubagent(w);
}
const extendCardOf = async (w: World) => [...(await w.human.cards())].reverse().find((c) => c.data.extend);
const skillsOf = (w: World, subagentId: string) => w.db.owner.select({ version: skills.version, status: skills.status }).from(skills).where(eq(skills.subagentId, subagentId));
const subCount = async (w: World) => (await w.db.owner.select({ id: subagents.id }).from(subagents)).length;

/** The known card's [learn again] as the button sends it: the same fields, plus the skill's id (D-fixg). */
async function learnAgainFromKnown(w: World, withRelearn: boolean) {
  await w.human.newChat();
  await w.human.say(WA);
  const known = [...(await w.human.cards())].reverse().find((c) => c.data.known)?.data.known as
    { subagentId: string; taskText: string; agentId?: string; startUrl?: string; orderAction?: string } | undefined;
  assert.ok(known, "the known skill is offered");
  await w.human.action({
    type: "teach_start", mode: "training", taskText: known.taskText,
    ...(known.agentId ? { agentId: known.agentId } : {}), ...(known.startUrl ? { startUrl: known.startUrl } : {}),
    ...(known.orderAction ? { orderAction: known.orderAction } : {}), ...(withRelearn ? { relearn: known.subagentId } : {}),
  });
  await approveSend(w);
  return known;
}

scenario("learn-again-writes-v2-of-the-same-skill", {}, async (w) => {
  const sub = await learn(w);
  const subs0 = await subCount(w);
  await learnAgainFromKnown(w, true);
  const card = await lastCard(w, "result");
  const save = card?.data.save as { draftSkillId: string; similar?: unknown } | undefined;
  assert.ok(save, "the result card holds the draft");
  const rows = await skillsOf(w, sub.id);
  assert.deepEqual(rows.map((r) => r.version).sort(), [1, 2], "the draft is version 2 of the SAME skill");
  assert.equal(await subCount(w), subs0, "no new skill was made");
  assert.equal(save.similar, undefined, "a relearn is the next version already: no update offer");
  await w.human.save();
  assert.equal(rows.length, 2);
  assert.equal((await skillsOf(w, sub.id)).filter((r) => r.status === "approved").length, 1, "one live version");
});

test("learn-again-button-carries-the-skill-id", async () => {
  const { REGISTRY } = await import("@/components/templates/registry");
  const id = "0194b2c0-0000-7000-8000-000000000001";
  const acts: Record<string, unknown>[] = [];
  const node = REGISTRY.text.versions[1]!.render({ markdown: "I know this one: x.", known: { subagentId: id, name: "x", taskText: "message chinnu" } }, (a) => acts.push(a as never))!;
  const { JSDOM } = await import("jsdom");
  const { createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const dom = new JSDOM("<div id=r></div>");
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(dom.window.document.getElementById("r")!);
  await act(async () => { root.render(createElement("div", null, node)); });
  const btn = [...dom.window.document.querySelectorAll("button")].find((b) => b.textContent === "learn again");
  assert.ok(btn, "the button is there");
  await act(async () => { btn.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  assert.equal(acts[0]?.type, "teach_start");
  assert.equal(acts[0]?.relearn, id, "[learn again] relearns THAT skill");
});

scenario("end-of-learning-offers-update-for-same-site-action", {}, async (w) => {
  const sub = await learn(w);
  await learnAgainFromKnown(w, false); // a learning run that is no relearn (e.g. [Learn from scratch]): it makes its own skill
  const save = (await lastCard(w, "result"))?.data.save as { draftSkillId: string; similar?: { subagentId: string; name: string } } | undefined;
  assert.ok(save?.similar, "a skill of the same site and action exists: the card offers it");
  assert.equal(save.similar.subagentId, sub.id);
  assert.equal(save.similar.name, "Chat message sending");
});

scenario("update-writes-the-next-version", {}, async (w) => {
  const sub = await learn(w);
  await learnAgainFromKnown(w, false);
  const save = (await lastCard(w, "result"))?.data.save as { draftSkillId: string; similar: { subagentId: string } };
  const subs0 = await subCount(w);
  const r = await w.human.action({ type: "subagent_update", draftSkillId: save.draftSkillId, subagentId: save.similar.subagentId });
  assert.ok(!(r as { error?: string }).error, `update works: ${(r as { error?: string }).error ?? ""}`);
  const rows = await skillsOf(w, sub.id);
  assert.deepEqual(rows.map((x) => x.version).sort(), [1, 2], "version 2 of the old skill");
  assert.equal(rows.filter((x) => x.status === "approved").length, 1, "the new one is live and signed");
  assert.equal(await subCount(w), subs0 - 1, "no second skill, and the draft's placeholder skill is removed (the agents list would count it)");
  const [last] = await w.db.owner.select({ skillId: runs.skillId }).from(runs).where(sql`${runs.mode} = 'training'`).orderBy(sql`${runs.createdAt} desc`).limit(1);
  const live = (await w.db.owner.select({ id: skills.id }).from(skills).where(sql`${skills.subagentId} = ${sub.id} and ${skills.status} = 'approved'`))[0];
  assert.equal(last?.skillId, live?.id, "the run points at the live version");
  const again = await w.human.action({ type: "subagent_update", draftSkillId: save.draftSkillId, subagentId: sub.id });
  assert.ok((again as { error?: string }).error, "a second press is refused");
});

scenario("save-as-new-still-works-next-to-update", {}, async (w) => {
  const sub = await learn(w);
  await learnAgainFromKnown(w, false);
  const subs0 = await subCount(w);
  await w.human.save("Another chat skill");
  assert.equal(await subCount(w), subs0, "the draft's own skill is saved (no extra row)");
  assert.equal((await skillsOf(w, sub.id)).length, 1, "the old skill is unchanged");
});

// ── fix 4: "do it 9 more times" ─────────────────────────────────────────────────────────────

/** The router reads the owner's words after a finished task: the saved skill, to be done more times (the count as given). */
const readsMore = (more: Record<string, unknown>) => (req: ModelRequest) => {
  const same = { ...req, text: req.text.replace(/<order>[^<]*<\/order>/g, `<order>${WA}</order>`) };
  return { ...(routeSkillPolicy(same) as object), ...more };
};
const brainMore = brainPolicy((msg, _s, req) => (msg === MORE ? intentReply(req, { intent: "new_order", order: msg }) : null));

scenario("do-it-9-more-times-becomes-extend-count-9", {}, async (w) => {
  const sub = await learn(w);
  const runs0 = (await w.allRuns()).length;
  w.model.use({ brain_reply: brainMore, route_skill: readsMore({ fit: "extends", extra: ["repeat"], repeat_count: 9 }) });
  await w.human.say(MORE);
  assert.equal((await w.allRuns()).length, runs0, "no run before the press");
  const card = await extendCardOf(w);
  assert.ok(card, "the extend card is shown");
  assert.equal((card.data.extend as { repeatCount?: number }).repeatCount, 9);
  assert.match(String(card.data.markdown), /do it 9 times/, "the card shows the number");
  await w.human.action({ type: "extend_start", subagentId: sub.id });
  const started = (await w.allRuns()).at(-1)!;
  assert.equal(started.mode, "training", "an extend run, not a replay");
  const ex = (started.loopState as { training?: { extend?: { repeat?: { count: number } } } }).training?.extend;
  assert.equal(ex?.repeat?.count, 9, "the extend run holds the count 9");
});

scenario("more-times-with-no-count-asks-for-it", {}, async (w) => {
  await learn(w);
  const runs0 = (await w.allRuns()).length;
  const cards0 = (await w.human.cards()).length;
  w.model.use({ brain_reply: brainMore, route_skill: readsMore({ fit: "extends", extra: ["repeat"] }) });
  await w.human.say(MORE);
  assert.equal(await extendCardOf(w), undefined, "no card whose main button can only refuse");
  assert.equal((await w.allRuns()).length, runs0, "no run (a plain replay of the order would lose the number)");
  const added = (await w.human.cards()).slice(cards0).map((c) => JSON.stringify(c.data));
  assert.ok(added.some((c) => /Say it again with the number, for example \\"do it 5 times\\"/.test(c)), "the app asks for the number (say it again with it)");
});

// ── fix 5: replay and the self-heal wait for the page ───────────────────────────────────────────

const SPLASH = "<!doctype html><html><body><div>End-to-end encrypted</div></body></html>";

scenario("replay-waits-for-load-before-step-1", {}, async (w) => {
  const sub = await learn(w);
  const explore0 = w.model.log.filter((r) => r.tool === "explore_act").length;
  // WhatsApp shows its loading screen (no controls) for the first looks, then the real page.
  let loads = 0;
  w.browser.serve("whatsapp.test", () => ({ html: loads < 1 ? SPLASH : waPage(w.wa) }));
  const settle = Tab.prototype.settle;
  let looks = 0;
  Tab.prototype.settle = async function (this: Tab, ...a: Parameters<Tab["settle"]>) {
    if (loads < 1 && this.url.includes("whatsapp.test") && ++looks >= 3) {
      loads = 1;
      await w.browser.load(this, this.url, "GET", new URLSearchParams());
    }
    return settle.apply(this, a);
  };
  try {
    await w.human.newChat();
    await w.human.say(WA);
    const known = [...(await w.human.cards())].reverse().find((c) => c.data.known)?.data.known as { subagentId: string; taskText: string };
    await w.human.action({ type: "run_start", subagentId: known.subagentId, taskText: known.taskText });
    await approveSend(w);
  } finally {
    Tab.prototype.settle = settle;
  }
  const r = await lastRun(w);
  assert.equal(r?.mode, "replay");
  assert.equal(r?.status, "done", "the replay waited for the page and did the steps");
  assert.equal(w.model.log.filter((x) => x.tool === "explore_act").length, explore0, "no heal call on the empty page");
  assert.ok(sub.id);
});

scenario("heal-never-on-empty-page", {}, async (w) => {
  await learn(w);
  const empty = { page_sig: "p-empty", els: [] } as never;
  const calls0 = w.model.log.length;
  let looked = 0;
  const c: HealContext = {
    runId: (await w.allRuns())[0]!.id, userId: w.user.id, sessionId: "0194b2c0-0000-7000-8000-0000000000bb", name: "x", stepNo: 1, done: [],
    turns: () => undefined, host: () => "web.whatsapp.com", aiError: () => undefined,
    look: async () => { looked++; return empty; },
  };
  const step = { id: "s01", intent: "open the search box", page: "p1", op: "CLICK", target: { role: "textbox", label: ["Search"], name: "Search" } } as never;
  const deps = await v4Deps({ params: [], pages: {}, start: undefined, urlFits: () => true } as never, {} as never, c, step);
  const out = await deps.aiResolve!({ step, snapshot: empty, last_failure: "no_match" } as never);
  assert.equal((out as { op: string }).op, "BLOCKED", "the step goes to the user");
  assert.equal(looked, LOAD_BACKOFF_MS.length, "it looked again with the training back-off first");
  assert.equal(w.model.log.length, calls0, "no model call on an empty page");
});

// ── review round: the server decides who may be updated ─────────────────────────────────────────

/** The skills' own order action (the run's `orderAction`), as the router stored it. */
const setAction = (w: World, subagentId: string, action: string) => w.db.owner.execute(sql`update runs set loop_state = jsonb_set(loop_state, '{orderAction}', ${JSON.stringify(action)}::jsonb)
  where skill_id in (select id from skills where subagent_id = ${subagentId})`);
const refusedUpdate = async (w: World, draft: string, target: string, rows: () => Promise<unknown>) => {
  const before = JSON.stringify(await rows());
  const r = await w.human.action({ type: "subagent_update", draftSkillId: draft, subagentId: target });
  assert.ok((r as { error?: string }).error, "the update is refused");
  assert.equal(JSON.stringify(await rows()), before, "nothing was written");
};
const draftOf = async (w: World) => ((await lastCard(w, "result"))?.data.save as { draftSkillId: string }).draftSkillId;

scenario("update-refused-for-a-skill-on-another-host", {}, async (w) => {
  await learn(w);
  await w.human.newChat();
  await ytOrder(w, "play husn song on youtube", { save: "play a song" });
  const yt = await savedSubagent(w);
  await setAction(w, yt.id, "send_message"); // the same action, so only the host differs
  await learnAgainFromKnown(w, false);
  await refusedUpdate(w, await draftOf(w), yt.id, () => skillsOf(w, yt.id));
});

scenario("update-refused-for-a-skill-with-another-action", {}, async (w) => {
  const a = await learn(w);
  await setAction(w, a.id, "search"); // the same host (whatsapp), another action
  await learnAgainFromKnown(w, false);
  await refusedUpdate(w, await draftOf(w), a.id, () => skillsOf(w, a.id));
});

scenario("update-refused-for-another-users-skill", {}, async (w) => {
  const a = await learn(w);
  await learnAgainFromKnown(w, false);
  const draft = await draftOf(w);
  const b = await world();
  try {
    const rows = () => skillsOf(w, a.id);
    const before = JSON.stringify(await rows());
    // B's own id, no RLS (the owner connection): only the code's own owner checks stand between B and A's rows.
    await assert.rejects(b.db.owner.transaction((tx) => updateFromDraft(tx as never, b.user.id, { draftSkillId: draft, subagentId: a.id })), SaveRefused);
    assert.equal(JSON.stringify(await rows()), before, "A's skill is unchanged");
  } finally {
    await b.close();
  }
});

// ── review round: the known card keeps the count ────────────────────────────────────────────────

const newVersion = (w: World, subagentId: string, change: (r: Record<string, unknown>) => Record<string, unknown>) => w.as(() => withUser(appDb(), w.user.id, async (tx) => {
  const [live] = (await tx.select().from(skills).where(eq(skills.subagentId, subagentId))).sort((x, y) => y.version - x.version);
  const r = await loadVerifiedSkill(tx, live!.id);
  const v = await writeSkillVersion(tx, { userId: w.user.id, subagentId, files: { "recipe.json": change(r.recipe as unknown as Record<string, unknown>), "fieldmap.json": r.fieldmap, "gates.json": r.gates } as never });
  await approveAndSign(tx, { skillId: v.id, userId: w.user.id });
}));
const repeating = (r: Record<string, unknown>) => ({ ...r, repeat: { from: "s03", to: "s04", count: "session.repeat_count" }, params: [...((r.params as object[]) ?? []), { name: "repeat_count", type: "number", required: true }] });

scenario("known-card-run-it-keeps-the-count", {}, async (w) => {
  const sub = await learn(w);
  await newVersion(w, sub.id, repeating); // a skill that already loops: no extend card, the known card is offered in a new chat
  await w.human.newChat();
  w.model.use({ route_skill: readsMore({ fit: "extends", extra: ["repeat"], repeat_count: 4 }) });
  await w.human.say(WA);
  const msg = (await w.chatMessages(w.human.chatId!)).find((m) => m.card.data.known);
  const known = msg?.card.data.known as { repeatCount?: number; subagentId: string; taskText: string } | undefined;
  assert.equal(known?.repeatCount, 4, "the known card carries the count");
  await w.human.action({ type: "run_start", subagentId: known!.subagentId, taskText: known!.taskText }, w.human.chatId, msg!.id); // as the [run it] button sends it
  const r = await lastRun(w);
  assert.equal(r?.mode, "replay");
  const held = await w.db.owner.select({ id: runValues.name }).from(runValues).where(and(eq(runValues.runId, r!.id), eq(runValues.name, "session.repeat_count")));
  assert.equal(held.length, 1, "the run holds the count 4 as its value");
});

// ── round 3: the known card's count, one press, one run ─────────────────────────────────────────

const countRows = async (w: World, runId?: string) => {
  const ids = new Set(runId ? [runId] : (await w.allRuns()).map((r) => r.id));
  return (await w.db.owner.select({ runId: runValues.runId }).from(runValues).where(eq(runValues.name, "session.repeat_count"))).filter((r) => ids.has(r.runId));
};
const knownMsg = async (w: World) => (await w.chatMessages(w.human.chatId!)).find((m) => m.card.data.known)!;
const pressRunIt = async (w: World, msg: { id: string; card: { data: Record<string, unknown> } }) => {
  const k = msg.card.data.known as { subagentId: string; taskText: string };
  return w.human.action({ type: "run_start", subagentId: k.subagentId, taskText: k.taskText }, w.human.chatId, msg.id);
};

scenario("known-card-count-the-skill-cannot-repeat-says-why-and-starts-nothing", {}, async (w) => {
  await learn(w);
  await w.human.newChat();
  await w.human.say(WA);
  const msg = await knownMsg(w);
  // A count the skill cannot take (over the cap), on a skill that does not loop: no silent plain replay.
  await w.db.owner.update(messages).set({ card: sql`jsonb_set(${messages.card}, '{data,known,repeatCount}', '25')` }).where(eq(messages.id, msg.id));
  const runs0 = (await w.allRuns()).length;
  const cards0 = (await w.human.cards()).length;
  await pressRunIt(w, msg);
  assert.equal((await w.allRuns()).length, runs0, "no run");
  const added = (await w.human.cards()).slice(cards0);
  assert.ok(added.some((c) => /This skill can't repeat yet: .*1 to 20/.test(String(c.data.markdown))), "the user is told why");
  assert.equal(added.filter((c) => c.data.extend).length, 0, "no extend card either");
  assert.equal((await countRows(w)).length, 0, "no count was written anywhere");
});

scenario("a-refused-start-writes-no-count-to-an-older-run", {}, async (w) => {
  const sub = await learn(w);
  await newVersion(w, sub.id, repeating);
  await w.human.newChat();
  w.model.use({ route_skill: readsMore({ fit: "extends", extra: ["repeat"], repeat_count: 4 }) });
  await w.human.say(WA);
  const msg = await knownMsg(w);
  await w.human.action({ type: "run_start", subagentId: sub.id, taskText: WA }); // an older run of the skill, open in this chat (no count)
  const older = (await w.allRuns()).at(-1)!;
  await w.db.owner.update(messages).set({ card: sql`${messages.card} #- '{data,known,closed}'` }).where(eq(messages.id, msg.id)); // the card is pressed again
  const runs0 = (await w.allRuns()).length;
  await pressRunIt(w, msg); // the chat's task is open: this start is refused
  assert.equal((await w.allRuns()).length, runs0, "no second run");
  assert.equal((await countRows(w, older.id)).length, 0, "the older run got no count");
});

scenario("a-double-click-on-the-known-card-posts-one-extend-card", {}, async (w) => {
  await learn(w);
  await w.human.newChat();
  w.model.use({ route_skill: readsMore({ fit: "same" }) });
  await w.human.say(WA);
  const msg = await knownMsg(w);
  await w.db.owner.update(messages).set({ card: sql`jsonb_set(${messages.card}, '{data,known,repeatCount}', '3')` }).where(eq(messages.id, msg.id)); // a count on a skill that can be extended
  const [r1, r2] = await Promise.all([pressRunIt(w, msg), pressRunIt(w, msg)]);
  assert.equal([r1, r2].filter((r) => (r as { error?: string }).error).length, 1, "the second press is refused");
  const cards = (await w.human.cards()).filter((c) => c.data.extend);
  assert.equal(cards.length, 1, "one extend card");
  assert.equal((cards[0]!.data.extend as { repeatCount?: number }).repeatCount, 3);
  assert.equal((await knownMsg(w).catch(() => undefined))?.card.data.known && ((await knownMsg(w)).card.data.known as { closed?: boolean }).closed, true, "the known card is closed");
});
