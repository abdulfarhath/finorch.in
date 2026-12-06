/**
 * CORE2-0 bench, WhatsApp audit rows: never searched / wrong or no chat row (fixed 5x on one path), "opened chat ✓"
 * on a wrong row, Send needs Yes (D-cc2), "typed ✓" with an empty box (D-147). SPEC-5 §7.2 whatsapp:*.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { approveSend, lastRun, pressSendAndConfirm, runSkill, savedSubagent, waOrder } from "../harness/flows";
import { whatsappScript } from "../harness/explorer-policy";
import { i2, i3 } from "../harness/invariants";
import { scenario } from "../harness/scenario";

const WA = "message chinnu saying hi on whatsapp";

scenario("whatsapp:search-before-open", { invariants: { skip: ["I2"] }, world: { explorer: { wa: whatsappScript({ skipSearch: true }) } } }, async (w) => {
  // A model that sees chinnu's row clicks it at once (the rule "search first" is only a prompt line today).
  await waOrder(w, WA);
  const runs = await w.allRuns();
  assert.deepEqual(i2(w, runs), [], "the act log shows the search for the contact before the row click");
});

scenario("whatsapp:list-order-changes-opens-right-row", {}, async (w) => {
  // Learned once; then the list changes: the order rotates on every load, a new unread chat is on top, and a new
  // chat "chinnu college" (it also matches the search) sits above chinnu's row. The same order again.
  await waOrder(w, WA, { save: "message a contact" });
  (w.wa.opts as { contacts: readonly string[] }).contacts = ["Amma", "chinnu college", "chinnu", "Office group", "husn", "Ravi", "Test contact"];
  await w.human.newChat();
  const before = w.opened().length;
  await w.human.say(WA);
  // D-rev20 / D-rev21 (CORE2-5): a new chat owns no skill, so a known order is offered ("I know this one") and runs
  // on [run it], as the user presses it. The checks below are the same: the replay opens chinnu's row and ends done.
  const card = [...(await w.human.cards())].reverse().find((c) => c.data.known);
  const known = card?.data.known as { subagentId: string; taskText: string } | undefined;
  assert.ok(known, "the known skill is offered in the new chat");
  await w.human.action({ type: "run_start", subagentId: known.subagentId, taskText: known.taskText });
  // Review (land13): [run it] must REPLAY the learned skill on the changed list (the scenario's point), not learn again.
  assert.equal((await lastRun(w))?.mode, "replay", "[run it] replays the learned skill");
  await approveSend(w);
  assert.deepEqual(w.opened().slice(before), ["chinnu"], "the second run opened chinnu's chat");
  assert.equal((await lastRun(w))?.status, "done");
});

scenario("whatsapp:wrong-row-is-not-ticked", { knownRed: "CORE2-4", invariants: { skip: ["I2"] }, world: { explorer: { wa: whatsappScript({ clickFirstRow: true }) } } }, async (w) => {
  // A "bad model" clicks the first row ("New chat 1"): that is no "opened chinnu's chat".
  await w.human.say(WA);
  const bad = i3(w, await w.allRuns());
  assert.deepEqual(bad, [], "no tick for a chat that is not the contact's");
  assert.ok(w.opened().includes("chinnu"), "self-heal opened chinnu's chat in the end");
});

scenario("whatsapp:send-only-after-yes", { world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  // Learning: nothing is sent until the user acts (D-152: the user presses Send in the site, then "I pressed Send").
  await w.human.say(WA);
  assert.equal((await lastRun(w))?.status, "ready_to_submit");
  assert.equal(w.sent().length, 0, "sent = 0 before the user's go-ahead");
  await pressSendAndConfirm(w);
  assert.deepEqual(w.sent().map((s) => s.text), ["hi"]);
  await w.human.save("message a contact");
  // Replay of the saved approve step: the field review, then "Click Send?"; the extension clicks only on Yes (D-cc2).
  const sub = await savedSubagent(w);
  const run = await runSkill(w, sub.id, WA);
  assert.equal(run?.status, "ready_to_submit", "the replay stops before Send");
  await w.human.action({ type: "field_review_confirm", runId: run!.id });
  assert.equal(w.sent().length, 1, "the replay waits for Yes");
  assert.ok(await w.human.button("Yes"), "the replay asks \"Click Send?\" [Yes]");
  await w.human.yes();
  assert.deepEqual(w.sent().map((s) => s.text), ["hi", "hi"]);
  assert.equal(w.probe(w.ext.tab)?.lastBubble, "hi", "after Yes the last bubble is hi");
});

scenario("whatsapp:lexical-box-typed-read-back", {}, async (w) => {
  // The message box is Lexical-like: a direct DOM write is put back; the typed tick comes after the read-back.
  await w.human.say(WA);
  const tick = w.ext.progress.find((p) => p.frame.steps.some((s) => s.intent === "type the message" && s.state === "saved"));
  assert.ok(tick, "\"type the message\" was ticked");
  assert.equal(tick.page?.composerText, "hi", "the box held hi when the tick came");
  assert.deepEqual(w.typed().filter((t) => t.box === "message").map((t) => t.text), ["hi"], "typed once");
});
