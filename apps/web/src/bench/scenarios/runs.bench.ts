/**
 * CORE2-0 bench, runs and chats rows: "Another run is still open", "paused" means 3 things, the next order learns
 * again, the skill under the wrong agent, the wrong WhatsApp tab; and the root-fixed new chat / run names.
 * SPEC-5 §7.2 runs:*. Turned green by CORE2-5 (except the regression row).
 */
import "../harness/env";
import assert from "node:assert/strict";
import { hasColumn } from "../harness/checks";
import { approveSend, lastCard, lastRun, savedSubagent, waOrder, ytOrder } from "../harness/flows";
import { i4 } from "../harness/invariants";
import { scenario } from "../harness/scenario";
import { HOSTS } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";
const YT = "play husn song on youtube";

scenario("runs:paused-run-in-chat-a-does-not-block-chat-b", { knownRed: "CORE2-5" }, async (w) => {
  // Chat A waits for the user at Send; the user opens chat B and gives another order.
  await w.human.say(WA);
  const a = (await lastRun(w))!;
  assert.equal(a.status, "ready_to_submit", "chat A waits at Send");
  const chatA = w.human.chatId!;
  await w.human.newChat();
  await ytOrder(w, YT);
  const texts = (await w.human.cards()).map((c) => JSON.stringify(c.data));
  assert.ok(!texts.some((t) => /another run is still open|still open in another chat|is still running/i.test(t)), "I5: no \"Another run is still open\"");
  const b = (await lastRun(w))!;
  assert.notEqual(b.id, a.id, "chat B started its own run");
  assert.equal(b.status, "done", "chat B's order ran to the end");
  assert.equal((await w.allRuns()).find((r) => r.id === a.id)?.status, "ready_to_submit", "chat A still waits");
  void chatA;
});

scenario("runs:waiting-vs-needs-repair-shown-apart", { knownRed: "CORE2-5" }, async (w) => {
  // A gate wait says "waiting for you"; a replay that cannot do a step says "needs repair: step n". Never only "paused".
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

scenario("runs:second-order-in-chat-replays", { knownRed: "CORE2-5", world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const asked = w.model.byTool("explore_act").length;
  await w.human.say("message husn saying hello on whatsapp");
  const second = (await lastRun(w))!;
  assert.equal(second.mode, "replay", "the second matching order in the chat replays the chat's skill");
  assert.equal(w.model.byTool("explore_act").length, asked, "no explorer call");
});

scenario("runs:skill-saved-under-chat-agent", { knownRed: "CORE2-5" }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  assert.equal(sub.agentId, w.agents.whatsapp, "the skill sits under the WhatsApp agent (the chat's agent)");
  assert.ok(await hasColumn(w, "chats", "agent_id"), "the chat owns its agent (chats.agent_id)");
});

scenario("runs:known-skill-routed-first", { knownRed: "CORE2-5", world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  // The same task in other words (the owner does not repeat the first order word for word).
  await waOrder(w, WA, { save: "message a contact" });
  await w.human.newChat();
  const asked = w.model.byTool("explore_act").length;
  await w.human.say("send hello to husn on whatsapp");
  const run = (await lastRun(w))!;
  assert.equal(run.mode, "replay", "a new chat with a known order replays the known skill");
  assert.equal(w.model.byTool("explore_act").length, asked, "no learning (no explorer call)");
});

scenario("runs:two-wa-tabs-acts-on-pinned-tab", { knownRed: "CORE2-5" }, async (w) => {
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
