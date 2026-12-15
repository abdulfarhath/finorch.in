/**
 * CORE2-0 bench, audit row "old order values typed" ("husn song" in WhatsApp, "chinnu" in YouTube) and R2.
 * SPEC-5 §7.2 values:*. Turned green by CORE2-1 (order-scoped values, one startRun) except the R2 regression.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { textHash } from "@orchesh/snapshot";
import { profileTable, q, runValuesProblems, subagentOf } from "../harness/checks";
import { approveSend, lastCard, lastRun, runSkill, typedOn, waOrder, ytOrder } from "../harness/flows";
import { aiUsage, and, eq } from "@orchesh/db";
import { i1, i9 } from "../harness/invariants";
import { intentReply } from "../harness/brain-policy";
import { scenario } from "../harness/scenario";
import { HOSTS } from "../harness/world";
import { POST as createRunRoute } from "@/app/api/runs/route";

const WA = "message chinnu saying hi on whatsapp";
const YT = "play husn song on youtube";

// Two items in knownRed ("CORE2-1+CORE2-5"): on 3ee61c1 the same-chat order also runs in the chat's OLD tab (a
// follow-up has no start page: the extension takes the allowed tab used last), so order-scoped values alone do not
// fix what the owner sees; the run must also open its own site (CORE2-5). The item that lands LAST removes the flag.
//
// CORE2-1 landed (order-scoped values: run_values per run, one value step at every start). Its part is removed from
// every flag. Still red, and why (checked on lane/core2-1):
// - same chat (wa-then-yt, yt-then-wa) and side task: CORE2-5, the follow-up runs in the chat's old tab (each run's
//   run_values already hold exactly its own order's values). The YouTube learning run may then still trip I9 (below).
// CORE2-3 landed (recipe format 4: {param} labels, start page, strict targets): the new-chat rows, the [run] button
// and POST /api/runs are green (their flags are removed).
// land13 (CORE2-1 + CORE2-3 merged onto CORE2-5 phase 2, D-land13): wa-then-yt-same-chat and side-task-values-isolated
// are green (flags removed). D-core2-2g: yt-then-wa-same-chat is green: the WhatsApp order's own site (route_skill)
// makes it a new site (WhatsApp's start page, its own tab), never the YouTube run's tab.

scenario("values:wa-then-yt-same-chat", {}, async (w) => {
  await waOrder(w, WA);
  await ytOrder(w, YT);
  assert.deepEqual(typedOn(w, HOSTS.wa), ["chinnu", "hi"]);
  assert.deepEqual(typedOn(w, HOSTS.yt), ["husn song"]);
  assert.equal((await w.chats()).length, 1, "both orders in the same chat");
  const runs = await w.allRuns();
  assert.equal(runs.length, 2);
  assert.deepEqual(runs.map((r) => r.status), ["done", "done"]);
  // CORE2-1: each order's values belong to its run (run_values), not to the user's hidden session.
  assert.deepEqual(await runValuesProblems(w), [], "run_values: each run holds exactly its own order's values");
});

scenario("values:wa-then-yt-new-chat", {}, async (w) => {
  await waOrder(w, WA);
  await w.human.newChat();
  await ytOrder(w, YT);
  assert.deepEqual(typedOn(w, HOSTS.wa), ["chinnu", "hi"]);
  assert.deepEqual(typedOn(w, HOSTS.yt), ["husn song"]);
  assert.equal((await w.chats()).length, 2);
  assert.deepEqual(await runValuesProblems(w), [], "run_values: each run holds exactly its own order's values");
});

scenario("values:yt-then-wa-same-chat", {}, async (w) => {
  await ytOrder(w, YT);
  await waOrder(w, WA);
  assert.ok(!typedOn(w, HOSTS.wa).some((t) => /husn/i.test(t)), "no husn in WhatsApp");
  assert.ok(!typedOn(w, HOSTS.yt).some((t) => /chinnu/i.test(t)), "no chinnu in YouTube");
  assert.deepEqual(typedOn(w, HOSTS.wa), ["chinnu", "hi"]);
  assert.deepEqual(w.sent().map((s) => [s.contact, s.text]), [["chinnu", "hi"]]);
  assert.deepEqual(await runValuesProblems(w), [], "run_values: each run holds exactly its own order's values");
});

scenario("values:yt-then-wa-new-chat", {}, async (w) => {
  await ytOrder(w, YT);
  await w.human.newChat();
  await waOrder(w, WA);
  assert.ok(!typedOn(w, HOSTS.wa).some((t) => /husn/i.test(t)), "no husn in WhatsApp");
  assert.deepEqual(typedOn(w, HOSTS.wa), ["chinnu", "hi"]);
  assert.deepEqual(await runValuesProblems(w), [], "run_values: each run holds exactly its own order's values");
});

// The page stays the same between loads here (no rotation, no new chat on top): this row is about values only; the
// changing list is recipes:replay-changed-list-no-pause (CORE2-3).
const STABLE = { wa: { rotate: false, newOnTop: false } };

scenario("values:run-button-other-contact", { world: STABLE }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const saved = (await lastCard(w, "result"))!.data.save as { draftSkillId: string };
  const subagentId = (await subagentOf(w, saved.draftSkillId)).id;
  const before = w.browser.events.length;
  // The skill page's [run] with a new order: "message husn saying hello".
  await runSkill(w, subagentId, "message husn saying hello on whatsapp", { approve: true });
  const after = w.browser.events.slice(before).filter((e) => e.kind === "typed").map((e) => String(e.data.text));
  assert.ok(after.length > 0, "the [run] typed the new order's values");
  assert.ok(after.every((t) => ["husn", "hello"].includes(t)), `typed only husn / hello, got ${JSON.stringify(after)}`);
  assert.deepEqual(w.sent().at(-1), { contact: "husn", text: "hello", tab: w.sent().at(-1)!.tab });
});

scenario("values:retry-uses-own-values", {}, async (w) => {
  // Run A stops before Send (the owner stops it); a newer order B runs to the end; then A is retried.
  await w.human.say(WA);
  const a = (await lastRun(w))!;
  await w.human.action({ type: "run_stop", runId: a.id });
  await w.human.newChat();
  await waOrder(w, "message husn saying hello on whatsapp");
  const before = w.browser.events.length;
  await w.human.open((await w.chats())[0]!.id);
  await w.human.action({ type: "run_retry", runId: a.id });
  const retried = w.browser.events.slice(before).filter((e) => e.kind === "typed").map((e) => String(e.data.text));
  assert.ok(retried.length > 0, "the retry typed something");
  assert.ok(retried.every((t) => ["chinnu", "hi"].includes(t)), `the retry of A types A's values (chinnu, hi), got ${JSON.stringify(retried)}`);
  assert.deepEqual(i1(w, await w.allRuns()), []);
});

scenario("values:side-task-values-isolated", {}, async (w) => {
  // The WhatsApp run waits at Send; a side task in the same chat plays a song; then the parked run resumes.
  // D-rev24 (A7, D-core2-2a): a side task is said as one ("first …"); a plain new order while a run is open opens a
  // new chat (no park), so the side task is asked for in words.
  await w.human.say(WA);
  const wa = (await lastRun(w))!;
  assert.equal(wa.status, "ready_to_submit");
  await w.human.say(`first ${YT}`);
  // D-rev25 (7): the side task ran in the SAME chat while the WhatsApp run was PARKED (paused, the chat's parked run).
  const yt = (await w.allRuns()).find((r) => r.id !== wa.id)!;
  assert.equal(yt.chatId, wa.chatId, "the side task is in the same chat");
  const during = (await w.allRuns()).find((r) => r.id === wa.id)!;
  assert.equal(during.status, "paused", "the WhatsApp run is parked (paused), not stopped");
  const [parked] = await q<{ id: string | null }>(w, `select parked_run_id as id from chat_task_state where chat_id = '${wa.chatId}'`);
  assert.equal(parked?.id, wa.id, "and it is the chat's parked run");
  assert.doesNotMatch(yt.goal ?? "", /^first\b/i, "no \"first\" left in the side task's order");
  const ytValues = await q<{ name: string; text_hash: string | null }>(w, `select name, text_hash from run_values where run_id = '${yt.id}'`);
  assert.ok(ytValues.length > 0 && ytValues.every((v) => !/first/i.test(v.name)), `the side task's value names: ${JSON.stringify(ytValues.map((v) => v.name))}`);
  // D-rev26: the values too: each is "husn song" (the side order's own), never "first husn song" or a WhatsApp value.
  const hashed = ytValues.filter((v) => v.text_hash);
  assert.ok(hashed.length > 0 && hashed.every((v) => v.text_hash === textHash("husn song")), "the side task's only value is husn song");
  const back = await w.human.button(/^resume$|back|go back/i);
  assert.ok(back, "the side task ended with a [resume] for the parked run");
  await w.human.click(back.label);
  await approveSend(w);
  assert.ok(!typedOn(w, HOSTS.yt).some((t) => /chinnu|^hi$/i.test(t)), `no WhatsApp value in YouTube: ${JSON.stringify(typedOn(w, HOSTS.yt))}`);
  assert.deepEqual(typedOn(w, HOSTS.yt), ["husn song"], "no \"first\" typed as a value");
  assert.deepEqual(w.sent().map((s) => [s.contact, s.text]), [["chinnu", "hi"]], "the parked run sent hi to chinnu");
  assert.deepEqual(await runValuesProblems(w), [], "run_values: each run holds exactly its own order's values");
  assert.deepEqual(i1(w, await w.allRuns()), []);
});

scenario("values:plain-order-while-waiting-opens-new-chat", {}, async (w) => {
  // D-rev25 (7, A7): a plain YouTube order while the WhatsApp run waits at Send is a new chat. The WhatsApp run is
  // untouched (still at Send, not parked) and none of its values reaches the new run.
  await w.human.say(WA);
  const wa = (await lastRun(w))!;
  assert.equal(wa.status, "ready_to_submit");
  await w.human.say(YT);
  const runs = await w.allRuns();
  const yt = runs.find((r) => r.id !== wa.id)!;
  assert.ok(yt, "the YouTube order started a run");
  assert.notEqual(yt.chatId, wa.chatId, "in a new chat");
  assert.equal(runs.find((r) => r.id === wa.id)!.status, "ready_to_submit", "the WhatsApp run still waits at Send");
  const [parked] = await q<{ id: string | null }>(w, `select parked_run_id as id from chat_task_state where chat_id = '${wa.chatId}'`);
  assert.equal(parked?.id ?? null, null, "nothing parked");
  assert.ok(!typedOn(w, HOSTS.yt).some((t) => /chinnu|^hi$/i.test(t)), "no WhatsApp value in YouTube");
  assert.deepEqual(typedOn(w, HOSTS.yt), ["husn song"]);
  assert.deepEqual(w.sent(), [], "nothing sent on WhatsApp");
  assert.deepEqual(await runValuesProblems(w), [], "run_values: each run holds exactly its own order's values");
});

// D-rev26 (3, the owner's bug): in a YouTube chat, "message chinnu saying hi" names no site. The action decides: the
// saved WhatsApp skill does it, so it runs on WhatsApp (its own tab); with no such skill the user is asked which app.
// Never typed into the YouTube tab.
scenario("values:yt-chat-message-no-site-goes-to-whatsapp-skill", {}, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  await w.human.newChat();
  await ytOrder(w, YT);
  await w.human.say("message chinnu saying hi");
  const offer = [...(await w.human.cards())].reverse().find((c) => (c.data as { known?: unknown }).known);
  const known = (offer?.data as { known?: { subagentId: string; taskText: string } } | undefined)?.known;
  assert.ok(known, "the WhatsApp skill is offered for it (I know this one)");
  // D-rev27 (G): the offer names the site it runs on.
  assert.match(String((offer!.data as { markdown?: string }).markdown), /on whatsapp\.test/);
  // D-rev27 (C): the prompt's rule 3 (no site named: the ONE skill of the same action, on any site) was sent, and the
  // answer followed it (the bench model picks across sites only while the prompt says so).
  const routed = w.model.byTool("route_skill").at(-1)!;
  assert.match(routed.text, /The order names no site: pick the ONE skill that does the same action, on any site\./);
  assert.doesNotMatch(routed.text, /husn song/, "the chat's earlier order is not sent to the route model (R2)");
  await w.human.action({ type: "run_start", subagentId: known.subagentId, taskText: known.taskText }); // [run it]
  await approveSend(w);
  assert.deepEqual(typedOn(w, HOSTS.yt), ["husn song"], "nothing typed on YouTube");
  assert.deepEqual(w.sent().map((s) => [s.contact, s.text]), [["chinnu", "hi"], ["chinnu", "hi"]], "sent on WhatsApp");
  const last = (await lastRun(w))!;
  assert.equal(last.mode, "replay");
  assert.deepEqual(await runValuesProblems(w), []);
});

scenario("values:yt-chat-message-no-site-no-skill-asks-which-app", {}, async (w) => {
  await ytOrder(w, YT);
  const runs = (await w.allRuns()).length;
  await w.human.say("message chinnu saying hi");
  assert.equal((await w.allRuns()).length, runs, "no run started");
  const ask = [...(await w.human.cards())].reverse().find((c) => /which app should i use/i.test(String((c.data as { markdown?: string }).markdown ?? "")));
  assert.ok(ask, "one question: which app");
  const opts = ((ask!.data as { buttons?: { action: { type: string; text: string } }[] }).buttons ?? []);
  assert.ok(opts.every((b) => b.action.type === "say" && /^message chinnu saying hi on /.test(b.action.text)), JSON.stringify(opts));
  assert.deepEqual(typedOn(w, HOSTS.yt), ["husn song"], "nothing typed on YouTube");
  assert.deepEqual(w.sent(), []);
});

scenario("values:yt-chat-route-fails-asks-which-app", {}, async (w) => {
  // D-rev27 (B): the route model fails: a site-less order is asked about, never continued in the YouTube tab.
  await ytOrder(w, YT);
  const runs = (await w.allRuns()).length;
  w.model.use({ route_skill: () => { throw new Error("bench: route model down"); } });
  await w.human.say("message chinnu saying hi");
  assert.equal((await w.allRuns()).length, runs, "no run started");
  assert.ok((await w.human.cards()).some((c) => /which app should i use/i.test(String((c.data as { markdown?: string }).markdown ?? ""))), "asked which app");
  assert.deepEqual(typedOn(w, HOSTS.yt), ["husn song"], "nothing typed on YouTube");
});

scenario("values:yt-run-live-message-is-not-a-steer", { invariants: false }, async (w) => {
  // D-rev27 (F): the YouTube run is live (it waits for the user); the brain reads "message chinnu saying hi" as a steer
  // of it. Its action (send a message) is not the run's (play): a new order, never handed to the YouTube run.
  const good = w.model.policy("explore_act")!;
  w.model.use({ explore_act: () => ({ op: "STUCK", reason: "two videos could fit" }) });
  await w.human.say(YT);
  const yt = (await lastRun(w))!;
  assert.ok(["waiting_human", "running"].includes(yt.status), `the YouTube run is live: ${yt.status}`);
  w.model.use({ explore_act: good, brain_reply: (req) => {
    const msg = req.text.slice(req.text.lastIndexOf("<message>"));
    return /message chinnu saying hi/.test(msg) ? intentReply(req, { intent: "steer", hint: "message chinnu saying hi" }) : intentReply(req, { intent: "question" });
  } });
  const hints = JSON.stringify(((await w.allRuns()).find((r) => r.id === yt.id)!.loopState as { training?: { hints?: unknown } }).training?.hints ?? []);
  await w.human.say("message chinnu saying hi");
  const after = (await w.allRuns()).find((r) => r.id === yt.id)!;
  assert.equal(JSON.stringify((after.loopState as { training?: { hints?: unknown } }).training?.hints ?? []), hints, "no hint given to the YouTube run");
  assert.ok(!typedOn(w, HOSTS.yt).some((t) => /chinnu|^hi$/i.test(t)), "nothing of it typed on YouTube");
  assert.equal((await w.chats()).length, 2, "a new order: its own chat (A7)");
});

// D-rev28: words for a live run go to it only when the brain's task action and site match the run's stored ones.
// A YouTube run that waits for the user (stuck), then words the brain reads as a steer of it.
async function liveYt(w: Parameters<Parameters<typeof scenario>[2]>[0], ask = false) {
  const good = w.model.policy("explore_act")!;
  w.model.use({ explore_act: () => (ask ? { op: "ASK", ask: { name: "session.song", label: "Song" }, reason: "which song?" } : { op: "STUCK", reason: "two videos could fit" }) });
  await w.human.say(YT);
  const yt = (await lastRun(w))!;
  assert.ok(["waiting_human", "running"].includes(yt.status), `the YouTube run is live: ${yt.status}`);
  return { yt, good };
}
const hintsOf = async (w: Parameters<Parameters<typeof scenario>[2]>[0], id: string) =>
  JSON.stringify(((await w.allRuns()).find((r) => r.id === id)!.loopState as { training?: { hints?: unknown } }).training?.hints ?? []);
const whichTask = async (w: Parameters<Parameters<typeof scenario>[2]>[0]) =>
  [...(await w.human.cards())].reverse().find((c) => /^Is this for the running .* task, or a new task\?(\n|$)/.test(String((c.data as { markdown?: string }).markdown ?? "")));

scenario("values:live-run-no-stored-action-asks-which-task", { invariants: false }, async (w) => {
  const { yt, good } = await liveYt(w);
  await w.db.owner.execute(`update runs set loop_state = loop_state - 'orderAction' where id = '${yt.id}'` as never);
  w.model.use({ explore_act: good, brain_reply: (req) => intentReply(req, { intent: "steer", hint: "message chinnu saying hi" }) });
  const hints = await hintsOf(w, yt.id);
  await w.human.say("message chinnu saying hi");
  const ask = await whichTask(w);
  assert.ok(ask, "one question: this task or a new task");
  assert.deepEqual(((ask!.data as { buttons?: { label: string }[] }).buttons ?? []).map((b) => b.label), ["for this task", "new task"]);
  assert.equal(await hintsOf(w, yt.id), hints, "no hint given to the YouTube run");
  assert.ok(!typedOn(w, HOSTS.yt).some((t) => /chinnu|^hi$/i.test(t)), "nothing of it typed on YouTube");
  assert.equal((await w.chats()).length, 1, "no new chat before the user chooses");
  // [new task]: the words as a new order (A7: its own chat).
  const btn = ((ask!.data as { buttons?: { label: string; action: Record<string, unknown> }[] }).buttons ?? []).find((b) => b.label === "new task")!;
  await w.human.action(btn.action as never);
  assert.equal((await w.chats()).length, 2, "[new task]: its own chat");
  assert.equal(await hintsOf(w, yt.id), hints);
});

// D-rev33 (R2/I4): a password-looking message sent to a live run with no stored action: the which-task question has no
// buttons, the line asks the user to say it again, and nothing of the message is in ANY table of the DB.
async function dbHolds(w: Parameters<Parameters<typeof scenario>[2]>[0], needle: string): Promise<string[]> {
  const tables = await q<{ table_name: string }>(w, `select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`);
  const hits: string[] = [];
  for (const { table_name } of tables) {
    const [r] = await q<{ n: string }>(w, `select count(*) as n from "${table_name}" t where row_to_json(t)::text like '%${needle}%'`);
    if (Number(r!.n) > 0) hits.push(table_name);
  }
  return hits;
}
scenario("values:live-run-password-message-nothing-stored", { invariants: false }, async (w) => {
  const { yt, good } = await liveYt(w);
  await w.db.owner.execute(`update runs set loop_state = loop_state - 'orderAction' where id = '${yt.id}'` as never);
  w.model.use({ explore_act: good, brain_reply: (req) => intentReply(req, { intent: "steer", hint: "use password Hunter2!x9 to log in" }) });
  const hints = await hintsOf(w, yt.id);
  await w.human.say("use password Hunter2!x9 to log in");
  const ask = await whichTask(w);
  assert.ok(ask, "the which-task question is asked");
  assert.deepEqual((ask!.data as { buttons?: unknown[] }).buttons ?? [], [], "no buttons carry the words");
  assert.match(JSON.stringify(ask!.data), /Please say it again without the secret/);
  assert.equal(await hintsOf(w, yt.id), hints, "no hint given to the run");
  assert.deepEqual(await dbHolds(w, "Hunter2"), [], "no table of the DB holds the password");
});

// D-rev33: [new task] pressed after the run ended: the words go on as a plain new order (the say path), no error.
scenario("values:which-task-new-task-after-run-ended-is-a-new-order", { invariants: false }, async (w) => {
  const { yt, good } = await liveYt(w);
  await w.db.owner.execute(`update runs set loop_state = loop_state - 'orderAction' where id = '${yt.id}'` as never);
  w.model.use({ explore_act: good, brain_reply: (req) => intentReply(req, { intent: "steer", hint: "message chinnu saying hi" }) });
  await w.human.say("message chinnu saying hi");
  const ask = await whichTask(w);
  assert.ok(ask, "the question is asked");
  const hints = await hintsOf(w, yt.id);
  const btn = ((ask!.data as { buttons?: { label: string; action: Record<string, unknown> }[] }).buttons ?? []).find((b) => b.label === "new task")!;
  await w.db.owner.execute(`update runs set status = 'stopped' where id = '${yt.id}'` as never);
  // The chat has moved on (its task points at no run): the button's run is not the chat's run any more, so only the
  // `other` path (the plain say) can handle it. Without it the press is "an old question" (an error line).
  await w.db.owner.execute(`update chat_task_state set run_id = null where run_id = '${yt.id}'` as never);
  w.model.use({ explore_act: good, brain_reply: (req) => intentReply(req, { intent: "new_order", order: "message chinnu saying hi" }) });
  const from = (await w.human.cards()).length;
  await w.human.action(btn.action as never);
  // The say path of a plain new order: the order starts (the brain names it a new order), the old question is not asked again.
  const after = JSON.stringify((await w.human.cards()).slice(from));
  // D-stop5: an order that starts no run yet (here: "Which app should I use?") carries no brain words ("I start now" would be false).
  assert.match(after, /I start now|Which app should I use\?/, "the words went on as a new order of the chat");
  assert.doesNotMatch(after, /task, or a new task\?/, "the question is not asked again");
  assert.equal(await hintsOf(w, yt.id), hints, "nothing given to the ended run");
  const texts = JSON.stringify((await w.human.cards()).slice(from));
  assert.doesNotMatch(texts, /went wrong|error|could not|not found/i, "no error is shown");
});


// CORE3 A3: a failed brain call is ONE honest line with its reason; it is never the which-task question and the
// words never go to the run. (Replaces "values:live-run-brain-fails-asks-which-task", D-rev28's old behaviour.)
scenario("values:live-run-brain-fails-says-why-not-which-task", { invariants: false }, async (w) => {
  const { yt, good } = await liveYt(w);
  w.model.use({ explore_act: good, brain_reply: () => { throw new Error("bench: brain down"); } });
  const hints = await hintsOf(w, yt.id);
  await w.human.say("message chinnu saying hi");
  assert.ok(!(await whichTask(w)), "never the which-task question");
  assert.ok((await w.human.cards()).some((c) => /AI service did not answer/.test(String((c.data as { markdown?: string }).markdown ?? ""))), "the honest line names the reason");
  assert.equal(await hintsOf(w, yt.id), hints, "no hint given to the YouTube run");
  assert.ok(!typedOn(w, HOSTS.yt).some((t) => /chinnu|^hi$/i.test(t)), "nothing of it typed on YouTube");
});

const chatRows = async (w: Parameters<Parameters<typeof scenario>[2]>[0]) =>
  (await w.db.owner.select({ id: aiUsage.id }).from(aiUsage).where(and(eq(aiUsage.userId, w.user.id), eq(aiUsage.purpose, "chat")))).length;

scenario("values:cap-failure-is-honest-not-which-task", { invariants: false }, async (w) => {
  const { yt, good } = await liveYt(w);
  // The run's cap is spent by the explorer (raw tokens). Brain calls do not charge it: the brain still answers.
  w.model.use({ explore_act: good, brain_reply: (req) => intentReply(req, { intent: "question" }) });
  await w.db.owner.insert(aiUsage).values({ userId: w.user.id, runId: yt.id, purpose: "chat", model: "bench", cacheReadT: 2_000_000 });
  const before = await chatRows(w);
  await w.human.say("what are you doing now?");
  assert.ok(!(await whichTask(w)), "no which-task question");
  assert.ok(!(await w.human.cards()).some((c) => /token limit/.test(String((c.data as { markdown?: string }).markdown ?? ""))), "cache reads count 0.1x and chat rows never charge the run cap");
  assert.ok((await chatRows(w)) > before, "the brain answered (its ai_usage row is kept)");
  // The brain's own daily budget is spent: one honest line, not the which-task question.
  await w.db.owner.insert(aiUsage).values({ userId: w.user.id, purpose: "chat", model: "bench", inputT: 500_000 });
  const hints = await hintsOf(w, yt.id);
  await w.human.say("message chinnu saying hi");
  assert.ok(!(await whichTask(w)), "never the which-task question");
  assert.ok((await w.human.cards()).some((c) => /chat budget for today/.test(String((c.data as { markdown?: string }).markdown ?? ""))), "the honest line names the budget");
  assert.equal(await hintsOf(w, yt.id), hints, "the words never go to the run");
});

scenario("values:brain-one-call-per-reply", { invariants: false }, async (w) => {
  // The answer has no `tools` list and a bare intent word: both are accepted at once (CORE3 A3), so ONE call.
  w.model.use({ brain_reply: () => ({ reply: "It is going well.", intent: "question" }) });
  await w.human.say(YT);
  const before = await chatRows(w);
  await w.human.say("how is it going?");
  assert.equal((await chatRows(w)) - before, 1, "one ai_usage row for one reply");
});

scenario("values:same-task-answer-remembered", { invariants: false }, async (w) => {
  // The YouTube run stays live (the explorer keeps saying STUCK), so every later message meets a LIVE run (CORE3 A3b).
  const { yt } = await liveYt(w);
  // D-choices R4: while the run waits for the owner (its stuck step) words naming no other task are the run's with no
  // question (choices.bench.ts steer:at-stuck-no-which-task). The owner pauses it here: a paused run is live but does not
  // wait for the owner's words, so the unclear words are still asked about, and the answer is remembered.
  await w.ext.control("pause");
  await w.idle();
  const asks = async () => (await w.human.cards()).filter((c) => /^Is this for the running .* task, or a new task\?$/.test(String((c.data as { markdown?: string }).markdown ?? ""))).length;
  const live = async () => ["waiting_human", "running", "paused"].includes((await w.allRuns()).find((r) => r.id === yt.id)!.status);
  // An unclear action ("other") is asked about once.
  w.model.use({ brain_reply: (req) => intentReply(req, { intent: "steer", hint: "message chinnu saying hi" }, { task_action: "other" }) });
  await w.human.say("do it like this");
  const ask = [...(await w.human.cards())].reverse().find((c) => /^Is this for the running .* task, or a new task\?$/.test(String((c.data as { markdown?: string }).markdown ?? "")));
  assert.ok(ask, "asked once");
  const btn = ((ask!.data as { buttons?: { label: string; action: Record<string, unknown> }[] }).buttons ?? []).find((b) => b.label === "for this task")!;
  await w.human.action(btn.action as never);
  assert.equal(((await w.allRuns()).find((r) => r.id === yt.id)!.loopState as { sameTaskOk?: boolean }).sameTaskOk, true, "[for this task] is remembered on the run");
  assert.ok(await live(), "the run is still live");
  const n = await asks();
  // Another unclear message: not asked again (same task).
  await w.human.say("and keep it short");
  assert.equal(await asks(), n, "not asked again for this run");
  assert.ok(await live(), "the run is still live");
  // Another task action is still a new order, never a steer of the run (D-rev28), also while it waits for the owner.
  await w.ext.control("resume");
  await w.idle();
  w.model.use({ brain_reply: (req) => intentReply(req, { intent: "steer", hint: "email ravi" }, { task_action: "send_email" }) });
  const hints = await hintsOf(w, yt.id);
  await w.human.say("send an email to ravi");
  assert.equal(await hintsOf(w, yt.id), hints, "no hint given to the YouTube run");
  assert.equal((await w.chats()).length, 2, "a new order: its own chat (A7)");
});

// CORE3 A3c: a stop reason comes from code fields only. The explorer's own words ("the page did not respond") reach
// neither a brain request nor the reply.
scenario("values:stop-reason-from-code-not-explorer-words", { invariants: false }, async (w) => {
  // The first act is a refused DONE whose reason holds the words: the engine keeps it as its last error (page-shaped text).
  let calls = 0;
  w.model.use({ explore_act: () => (calls++ === 0 ? { op: "DONE", reason: "page did not respond ZQX" } : { op: "STUCK", reason: "two videos could fit" }) });
  await w.human.say(YT);
  w.model.use({ brain_reply: (req) => intentReply(req, { intent: "question" }, { reply: "It stopped. Why: see the state." }) });
  await w.human.say("why did it stop?");
  const reqs = w.model.byTool("brain_reply");
  assert.ok(reqs.length > 0, "the brain was asked");
  const hit = reqs.map((r) => ({ r, i: r.text.replace(/step the user does in the tab: [^\n]*/g, "").search(/ZQX/) })).find((x) => x.i >= 0);
  assert.ok(!hit, `the explorer's words are not in any brain request: ${hit ? JSON.stringify(hit.r.text.replace(/step the user does in the tab: [^\n]*/g, "").slice(Math.max(0, hit.i - 250), hit.i + 40)) : ""}`);
  const cards = await w.human.cards();
  const asked = cards.map((c) => JSON.stringify(c.data)).lastIndexOf(cards.map((c) => JSON.stringify(c.data)).filter((t) => /why did it stop/.test(t)).pop()!);
  assert.ok(asked >= 0 && cards.slice(asked + 1).length > 0, "the brain replied");
  assert.ok(cards.slice(asked + 1).every((c) => !/ZQX/.test(JSON.stringify(c.data))), "nor in the reply");
  assert.ok(/Why it stopped: /.test(reqs[reqs.length - 1]!.text), "the code fact is in the brain's state");
});

scenario("values:live-yt-search-on-whatsapp-is-a-new-chat", { invariants: false }, async (w) => {
  // Finding 3: search is a follow-up action of play, but the named site differs: always another task (site first).
  const { yt, good } = await liveYt(w);
  w.model.use({ explore_act: good, brain_reply: (req) => intentReply(req, { intent: "steer", hint: "search ravi on whatsapp" }) });
  const hints = await hintsOf(w, yt.id);
  await w.human.say("search ravi on whatsapp");
  assert.equal(await hintsOf(w, yt.id), hints, "no hint given to the YouTube run");
  assert.ok(!typedOn(w, HOSTS.yt).some((t) => /ravi/i.test(t)), "nothing of it typed on YouTube");
  assert.equal((await w.chats()).length, 2, "a new order: its own chat (A7)");
});

scenario("values:live-yt-site-name-not-a-host-is-not-a-steer", { invariants: false }, async (w) => {
  // D-rev32 (3): the brain names the site as a word ("whatsapp"), not a host: the site check is never skipped.
  const { yt, good } = await liveYt(w);
  w.model.use({ explore_act: good, brain_reply: (req) => intentReply(req, { intent: "steer", hint: "search ravi" }, { task_action: "search", site: "whatsapp" }) });
  const hints = await hintsOf(w, yt.id);
  await w.human.say("search ravi on whatsapp");
  assert.equal(await hintsOf(w, yt.id), hints, "no hint given to the YouTube run");
  assert.ok(!typedOn(w, HOSTS.yt).some((t) => /ravi/i.test(t)), "nothing of it typed on YouTube");
  const asked = !!(await whichTask(w));
  assert.ok(asked || (await w.chats()).length === 2, "asked which task, or a new chat: never the YouTube run's");
});

scenario("values:wait-answer-order-is-not-the-answer", { invariants: false }, async (w) => {
  const { yt, good } = await liveYt(w, true);
  const at = (await w.allRuns()).find((r) => r.id === yt.id)!;
  assert.equal((at.loopState as { training?: { phase?: string } }).training?.phase, "ask", "the run asks which song");
  w.model.use({ explore_act: good, brain_reply: (req) => {
    const msg = req.text.slice(req.text.lastIndexOf("<message>"));
    return /message chinnu saying hi/.test(msg) ? intentReply(req, { intent: "answer" }) : intentReply(req, { intent: "question" });
  } });
  // session.song was filled from the order itself ("play husn song"): the message must change nothing of the run's.
  const valsOf = () => q<{ name: string; text_hash: string | null; source: string }>(w, `select name, text_hash, source from run_values where run_id = '${yt.id}' order by name`);
  const before = await valsOf();
  await w.human.say("message chinnu saying hi");
  const after = await valsOf();
  assert.deepEqual(after, before, "not stored as the answer");
  assert.ok(!after.some((v) => v.text_hash === textHash("message chinnu saying hi")), "the order is no value of the run");
  assert.ok(!typedOn(w, HOSTS.yt).some((t) => /chinnu|^hi$/i.test(t)), "nothing of it typed on YouTube");
  assert.equal((await w.chats()).length, 2, "a new order: its own chat (A7)");
  const still = (await w.allRuns()).find((r) => r.id === yt.id)!;
  assert.equal((still.loopState as { training?: { phase?: string } }).training?.phase, "ask", "the YouTube question is still open (not consumed)");
});

scenario("values:run-it-run-keeps-order-action", { invariants: false }, async (w) => {
  // D-rev28 (2): a run started by [run it] stores its order action at creation (the skill's own), so a site-less
  // message of another action is never typed on its site.
  await ytOrder(w, YT, { save: "play a song" });
  await w.human.newChat();
  const before = (await w.allRuns()).length;
  await w.human.say(YT);
  assert.equal((await w.allRuns()).length, before, "offered, not run unasked");
  const offer = [...(await w.human.cards())].reverse().find((c) => (c.data as { known?: unknown }).known);
  const known = (offer?.data as { known?: { subagentId: string; taskText: string; orderAction?: string } } | undefined)?.known;
  assert.ok(known, "I know this one");
  assert.equal(known.orderAction, "play", "the router's action rides on the card");
  // [run it], as the card's button sends it (renderers/data.tsx).
  await w.human.action({ type: "run_start", subagentId: known.subagentId, taskText: known.taskText, orderAction: "play" });
  const run = (await lastRun(w))!;
  assert.equal((run.loopState as { orderAction?: string }).orderAction, "play", "stored at creation");
  await w.human.say("message chinnu saying hi");
  assert.deepEqual(typedOn(w, HOSTS.yt).filter((t) => /chinnu|^hi$/i.test(t)), [], "nothing of it typed on YouTube");
  assert.deepEqual(w.sent(), []);
});

scenario("values:api-runs-start-same-path", { world: STABLE }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const saved = (await lastCard(w, "result"))!.data.save as { draftSkillId: string };
  const subagentId = (await subagentOf(w, saved.draftSkillId)).id;
  const before = w.browser.events.length;
  const res = await w.as(() => createRunRoute(new Request("http://app.bench.test/api/runs", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ subagentId, values: { "session.contact": "husn", "session.message": "hello" } }),
  })));
  assert.equal(res.status, 201, `POST /api/runs with values: ${res.status} ${await res.clone().text()}`);
  const { run } = (await res.json()) as { run: { id: string; mode: "replay" | "prepare" } };
  await w.ext.start({ run_id: run.id, mode: run.mode });
  await w.idle();
  await approveSend(w);
  const typed = w.browser.events.slice(before).filter((e) => e.kind === "typed").map((e) => String(e.data.text));
  assert.deepEqual(typed.filter((t) => t), ["husn", "hello"]);
});

scenario("values:profile-pan-kept", { world: { values: { "session.pan": { value: "ABCPE1234F", label: "PAN" } } } }, async (w) => {
  // The PAN is a profile value (profile scope, CORE2-1); a WhatsApp order later does not clear it; no run writes it.
  assert.ok(await profileTable(w, "profile_values"), "profile_values: the profile scope exists");
  await waOrder(w, WA);
  const [pan] = await q<{ n: number }>(w, `select count(*)::int as n from profile_values where user_id = '${w.user.id}' and name = 'profile.pan' and valid`);
  assert.equal(pan!.n, 1, "profile.pan is still set after a WhatsApp order");
  // V-5: nothing writes a run value into the profile. The WhatsApp order's values stay with its run.
  const names = await q<{ name: string }>(w, `select name from profile_values where user_id = '${w.user.id}' order by name`);
  assert.deepEqual(names.map((r) => r.name), ["profile.pan"], "no run wrote a profile value");
  assert.deepEqual(await runValuesProblems(w), [], "the order's values are run values");
});
// CORE2-1: the world's `values` seed now goes through the user's profile write path (saveProfileValues, what settings /
// a profile card call), so the PAN is a profile value. The /lite run that reads it from the profile is
// lite:login-fill-captcha-submit-yes (its world values are profile values too).

// SPEC-5 §7.2 expected this row green on 3ee61c1. The bench found an R2 leak on the owner's YouTube order: the
// learning run saves the clicked result's label "husn song (official video)" (it holds the value; only a label EQUAL
// to a value is dropped today) in the recipe, and the tidy request sends it to the model. CORE2-3 RC-3 / RC-10
// (labels become {param}; a recipe never holds a value) fixes it. Learnings: loop/LEARNINGS.md (CORE2-0).
// Owner decision 7 Dec 2026 (R3): list labels are NOT hidden; the explorer may see a row named after a contact ("husn").
// R2 is unchanged: code-originated values never reach a model (typed values, session/profile values, tool arguments,
// recipe_tidy / route / brain prompts, failure reasons). i9 allows only the quoted labels of the page-table rows.
scenario("values:model-never-sees-values", {}, async (w) => {
  // Each order in its own chat (the same-chat leak is part of values:wa-then-yt-same-chat, CORE2-1).
  await waOrder(w, WA);
  await w.human.newChat();
  await ytOrder(w, YT);
  // I9 runs in the invariants too; here it is the scenario's own check, with the values named.
  assert.deepEqual(i9(w, await w.allRuns(), ["chinnu", "husn song"]), []);
  assert.ok(w.model.byTool("explore_act").length > 0, "the explorer was asked");
  // Everything of an explorer request except the quoted row labels of its page table stays value-free (R2).
  for (const r of w.model.byTool("explore_act")) {
    const page = r.text.slice(r.text.lastIndexOf("<page>"));
    const stateOnly = page.split("\n").map((l) => l.replace(/^(\[\d+\] \w+) "(?:[^"\\]|\\.)*"/, "$1")).join("\n");
    assert.ok(!/chinnu|husn/i.test(stateOnly), `explorer request #${r.n}: the page table holds a value outside a row label`);
  }
  // Tool arguments the explorer returned never carry a value (the model names session.x; code types it).
  for (const a of w.model.byTool("explore_act")) assert.ok(!/chinnu|husn/i.test(JSON.stringify(a.answer ?? "")), `explorer answer #${a.n} holds a value`);
});
