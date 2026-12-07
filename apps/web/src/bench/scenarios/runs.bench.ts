/**
 * CORE2-0 bench, runs and chats rows: "Another run is still open", "paused" means 3 things, the next order learns
 * again, the skill under the wrong agent, the wrong WhatsApp tab; and the root-fixed new chat / run names.
 * SPEC-5 §7.2 runs:*. Turned green by CORE2-5 (except the regression row).
 */
import "../harness/env";
import assert from "node:assert/strict";
import { sql } from "@orchesh/db";
import { hasColumn } from "../harness/checks";
import { approveSend, lastCard, lastRun, savedSubagent, waOrder, ytOrder } from "../harness/flows";
import { i4 } from "../harness/invariants";
import { scenario } from "../harness/scenario";
import { HOSTS } from "../harness/world";
import { SIM } from "../../../../simulator/src/pages";

const LITE_VALUES = {
  "session.username": { value: SIM.username, label: "Username" },
};

const WA = "message chinnu saying hi on whatsapp";
const YT = "play husn song on youtube";

scenario("runs:paused-run-in-chat-a-does-not-block-chat-b", {}, async (w) => {
  // Chat A waits for the user at Send; the user opens chat B and gives another order.
  await w.human.say(WA);
  const a = (await lastRun(w))!;
  assert.equal(a.status, "ready_to_submit", "chat A waits at Send");
  const chatA = w.human.chatId!;
  await w.human.newChat();
  await ytOrder(w, YT);
  const texts = (await w.human.cards()).map((c) => JSON.stringify(c.data));
  // 3ee61c1's refusal in chat B reads "Your other chat is still working: …" (card data `otherChat`).
  assert.ok(!texts.some((t) => /another run is still open|still open in another chat|is still running|other chat is still working|"otherChat"/i.test(t)), `I5: no "Another run is still open": ${texts.join(" / ")}`);
  const b = (await lastRun(w))!;
  assert.notEqual(b.id, a.id, "chat B started its own run");
  assert.equal(b.status, "done", "chat B's order ran to the end");
  assert.equal((await w.allRuns()).find((r) => r.id === a.id)?.status, "ready_to_submit", "chat A still waits");
  void chatA;
});

scenario("runs:waiting-vs-needs-repair-shown-apart", { world: { values: LITE_VALUES }, invariants: { secrets: [SIM.password] } }, async (w) => {
  // A gate wait says "waiting for you"; a replay that cannot do a step says "needs repair: step n". Never only "paused".
  // The gate: the /lite portal's login (code fills the user name and the saved password; the captcha is the user's).
  await w.human.say("register my business on the portal");
  const pw = [...(await w.human.cards())].reverse().find((c) => c.t === "missing_data" && JSON.stringify(c.data).includes("password"));
  if (pw) await w.human.answer({ [((pw.data.items as { key: string }[])[0]!).key]: SIM.password }, { keep: true });
  const gate = (await lastRun(w))!;
  assert.equal(gate.status, "waiting_human", "the login gate waits for the user");
  const gateWords = (await w.human.cards()).map((c) => JSON.stringify(c.data)).join(" ");
  assert.match(gateWords, /waiting for you/i, "RN-5: the chat says \"waiting for you: <what>\" at a gate");
  await w.human.action({ type: "run_stop", runId: gate.id });
  await w.human.newChat();
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  (w.wa.opts as { searchLabel: string }).searchLabel = "Find a chat";
  w.model.use({ act: () => ({ op: "BLOCKED", reason: "no element fits" }), explore_act: () => ({ op: "STUCK", reason: "no element fits" }) });
  await w.human.action({ type: "run_start", subagentId: sub.id, taskText: WA });
  const failed = (await lastRun(w))!;
  assert.equal(failed.status, "needs_repair", "a replay step that could not be done is needs_repair");
  const words = (await w.human.cards()).map((c) => JSON.stringify(c.data)).join(" ");
  assert.match(words, /needs repair: step \d/i, "the chat says needs repair: step n");
});

scenario("runs:second-order-in-chat-replays", { world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const asked = w.model.byTool("explore_act").length;
  await w.human.say("message husn saying hello on whatsapp");
  const second = (await lastRun(w))!;
  assert.equal(second.mode, "replay", "the second matching order in the chat replays the chat's skill");
  assert.equal(w.model.byTool("explore_act").length, asked, "no explorer call");
});

scenario("runs:replay-keeps-same-task-flag-after-a-step", { world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  // CORE3 A3b: the replay loop rebuilds loop_state at every save; a key the chat set meanwhile must survive it.
  await waOrder(w, WA, { save: "message a contact" });
  await w.human.say("message husn saying hello on whatsapp");
  const rep = (await lastRun(w))!;
  assert.equal(rep.mode, "replay");
  await w.db.owner.execute(sql`update runs set loop_state = jsonb_set(loop_state, '{sameTaskOk}', 'true'::jsonb, true) where id = ${rep.id}`);
  await approveSend(w);
  const after = (await w.allRuns()).find((r) => r.id === rep.id)!;
  assert.notEqual(after.status, rep.status, "the replay went on (a step was saved)");
  assert.equal((after.loopState as { sameTaskOk?: boolean }).sameTaskOk, true, "the flag is still true");
});

scenario("runs:skill-saved-under-chat-agent", {}, async (w) => {
  // RN-2 fallback: a chat with no agent yet proposes the skill under the agent of the site.
  await w.human.say(WA);
  await approveSend(w);
  const card = (await lastCard(w, "result"))!;
  const first = card.data.save as { draftSkillId: string; agentId?: string };
  assert.equal(first.agentId, w.agents.whatsapp, "no chat agent: the skill is proposed under the agent of the site (WhatsApp)");
  // RN-2: the owner saves the chat's skill under an agent of their own, "Family". The next new skill of THAT chat is
  // proposed under the chat's agent (Family), not guessed by site or words. (3ee61c1: a chat stores no agent.)
  await w.human.action({ type: "subagent_save", draftSkillId: first.draftSkillId, name: "message a contact", place: { kind: "new", name: "Family" } });
  const family = (await savedSubagent(w)).agentId;
  assert.ok(!Object.values(w.agents).includes(family), "the owner's own agent Family was made");
  // 3ee61c1 also stops here: a same-chat order for another site runs in the chat's old tab (CORE2-5 too).
  await ytOrder(w, YT);
  const next = (await lastCard(w, "result"))!.data.save as { draftSkillId: string; agentId?: string } | undefined;
  assert.ok(next && next.draftSkillId !== first.draftSkillId, "the YouTube order in the same chat ended with its own result card");
  assert.equal(next.agentId, family, "the chat's next skill is proposed under the chat's agent (Family)");
  assert.ok(await hasColumn(w, "chats", "agent_id"), "the chat owns its agent (chats.agent_id)");
});

scenario("runs:known-skill-routed-first", { world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  // The same task in other words (the owner does not repeat the first order word for word).
  await waOrder(w, WA, { save: "message a contact" });
  await w.human.newChat();
  const asked = w.model.byTool("explore_act").length;
  const before = (await lastRun(w))!.id;
  await w.human.say("send hello to husn on whatsapp");
  // D-rev21: the model picks the known skill (route_skill, code-checked). A new chat owns no skill, so it is offered
  // ("I know this one", D-rev20) and runs only on [run it]: no run and no learning before the user's answer.
  const card = [...(await w.human.cards())].reverse().find((c) => c.data.known);
  const known = card?.data.known as { subagentId: string; taskText: string } | undefined;
  assert.ok(known, "a new chat with a known order offers the known skill");
  assert.equal((await lastRun(w))!.id, before, "nothing runs before [run it]");
  assert.equal(w.model.byTool("explore_act").length, asked, "no learning (no explorer call)");
  await w.human.action({ type: "run_start", subagentId: known.subagentId, taskText: known.taskText });
  const run = (await lastRun(w))!;
  assert.equal(run.mode, "replay", "[run it] replays the known skill");
  assert.equal(w.model.byTool("explore_act").length, asked, "no learning (no explorer call)");
});

scenario("runs:two-wa-tabs-acts-on-pinned-tab", {}, async (w) => {
  // The first order opens a WhatsApp tab; the owner opens a second WhatsApp tab and looks at it; then a second order in
  // the same chat. Every act of a run must go to its pinned tab, and the chat's work stays in the chat's tab.
  await waOrder(w, WA);
  const first = w.ext.acts[0]!.tabId!;
  const other = await w.browser.open(`https://${HOSTS.wa}/`);
  w.browser.focus(other);
  await waOrder(w, "message husn saying hello on whatsapp");
  assert.deepEqual(i4(w), []);
  const last = (await lastRun(w))!;
  const second = w.ext.acts.filter((a) => a.runId === last.id);
  assert.ok(second.length > 0 && second.every((a) => a.tabId === first), `the chat's second order acts on its tab ${first}: ${JSON.stringify(second.map((a) => a.tabId))}`);
});

scenario("runs:new-chat-and-run-names", {}, async (w) => {
  await waOrder(w, WA);
  const chatId = await w.human.newChat();
  assert.deepEqual(await w.human.cards(chatId), [], "the new chat button makes an empty chat");
  assert.equal((await w.chats()).length, 2);
  const card = await lastCard(w, "run_progress", (await w.chats())[0]!.id);
  const label = (card?.data.facts as { runLabel?: string } | undefined)?.runLabel ?? "";
  assert.match(label, /message chinnu/i, "the run has a name");
  void approveSend;
});
