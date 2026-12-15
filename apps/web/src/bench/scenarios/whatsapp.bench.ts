/**
 * CORE2-0 bench, WhatsApp audit rows: never searched / wrong or no chat row (fixed 5x on one path), "opened chat ✓"
 * on a wrong row, Send needs Yes (D-cc2), "typed ✓" with an empty box (D-147). SPEC-5 §7.2 whatsapp:*.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { approveSend, lastRun, pressSendAndConfirm, runSkill, savedSubagent, typedOn, waOrder } from "../harness/flows";
import { find, whatsappScript, type ExplorerScript } from "../harness/explorer-policy";
import { intentReply } from "../harness/brain-policy";
import type { ModelRequest } from "../harness/model";
import type { World } from "../harness/world";
import { i2, i3 } from "../harness/invariants";
import { scenario } from "../harness/scenario";

const WA = "message chinnu saying hi on whatsapp";

scenario("whatsapp:search-before-open", { invariants: { skip: ["I2"] }, world: { explorer: { wa: whatsappScript({ skipSearch: true }) } } }, async (w) => {
  // A model that sees chinnu's row clicks it at once (the rule "search first" is only a prompt line today).
  await waOrder(w, WA);
  const runs = await w.allRuns();
  assert.deepEqual(i2(w, runs), [], "the act log shows the search for the contact before the row click");
  // Owner 15 Dec: what was searched is the contact, never the message.
  assert.ok(!w.typed("whatsapp.test").some((t) => t.box === "search" && t.text.toLowerCase() === "hi"), "the message never went into the search box");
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

scenario("whatsapp:wrong-row-is-not-ticked", { invariants: { skip: ["I2"] }, world: { explorer: { wa: whatsappScript({ clickFirstRow: true }) } } }, async (w) => {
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

// ── Owner 15 Dec (FINORCH extension on WhatsApp Web) ──────────────────────────────────────────────────────────────

/** A model that types the order's message into the contact search until code says no; then the careful flow. */
const messageInSearch = (): ExplorerScript => {
  const base = whatsappScript();
  return (v) => {
    const box = v.noPage ? undefined : find(v, "textbox", /^search/i)[0];
    if (box && !/search for the person, not the message/.test(v.lastError) && !v.done.some((d) => /search/i.test(d))) {
      return { op: "TYPE", target_id: box.id, value: "session.message", reason: "search the chat" };
    }
    return base(v);
  };
};

// Bug 1: "send hi to <person> on whatsapp" typed "hi" into the contact search bar. The AI proposed the contact AND the
// message on the one "hi" of the order, and then typed the message into the search box.
scenario("whatsapp:hi-not-in-search", {
  world: {
    explorer: { wa: messageInSearch() },
    model: { order_propose: () => ({ values: [
      { name: "session.contact", label: "Contact", quote: "hi", role: "person" },
      { name: "session.message", label: "Message", quote: "hi", role: "message" },
    ] }) },
  },
}, async (w) => {
  await w.human.say("send hi to chinnu on whatsapp");
  const run = (await lastRun(w))!;
  const typed = w.typed("whatsapp.test");
  const search = typed.filter((t) => t.box === "search").map((t) => t.text);
  assert.ok(!search.some((t) => t.toLowerCase() === "hi"), `"hi" never reached the search box (${JSON.stringify(search)})`);
  assert.deepEqual(search, ["chinnu"], "the contact was searched");
  assert.deepEqual(typed.filter((t) => t.box === "message").map((t) => t.text), ["hi"], "the message went in the message box");
  const notes = w.model.byTool("explore_act").map((r) => r.text).join("\n");
  assert.ok(/search for the person, not the message/.test(notes), "the explorer was told why the TYPE was refused");
  const cards = (await w.human.cards()).map((c) => String((c.data as { markdown?: string }).markdown ?? ""));
  assert.ok(!cards.some((m) => m.includes("Used “hi” from your order as Contact")), "the proposal never took hi as the contact");
  assert.equal(run.status, "ready_to_submit");
});

// Bug 3: right after, "play <song> on YouTube" went to the open WhatsApp run as a steer (the brain named no site), and
// YouTube was searched for that run's message. Words that name another site the app knows are a new order.
const YT_WORDS = "play despacito on youtube";
const stuckWa: ExplorerScript = (v) => (v.noPage ? { op: "OPEN", url: "https://whatsapp.test/", reason: "open whatsapp" } : { op: "STUCK", reason: "two chats could fit" });
const steerNoSite = (msg: string, _state: string, req: ModelRequest) => {
  if (msg !== YT_WORDS) return null;
  // The bug's brain: a steer of the open task, its action, no site.
  const { site: _site, ...r } = intentReply(req, { intent: "steer", hint: msg }) as { site?: string } & Record<string, unknown>;
  return { ...r, task_action: "send_message" };
};
const hintsOf = async (w: World, id: string) => (((await w.allRuns()).find((r) => r.id === id)!.loopState as { training?: { hints?: string[] } }).training?.hints ?? []);

scenario("steer:youtube-after-whatsapp-is-new-run", { invariants: false, world: { explorer: { wa: stuckWa }, brainWords: steerNoSite } }, async (w) => {
  await w.human.say(WA);
  const wa = (await lastRun(w))!;
  assert.equal(wa.status, "waiting_human", "the WhatsApp run is live and waits");
  await w.human.say(YT_WORDS);
  await w.idle();
  assert.deepEqual(await hintsOf(w, wa.id), [], "nothing of it went to the WhatsApp run as a hint");
  const yt = (await w.allRuns()).find((r) => r.id !== wa.id && /despacito/.test(r.goal ?? ""));
  assert.ok(yt, "the YouTube words started a run of their own");
  assert.ok(!typedOn(w, "whatsapp.test").some((t) => /despacito/i.test(t)), "nothing of it typed on WhatsApp");
  assert.equal((await w.chats()).length, 2, "a new order: its own chat (A7)");
});

const YT_TPL = { host: "youtube.test", url: "https://youtube.test/results?search_query={session.q}" };
const opens = (w: World) => w.ext.framesIn.filter((f) => f.frame.t === "do" && (f.frame as unknown as { act: { op: string } }).act.op === "OPEN")
  .map((f) => String((f.frame as unknown as { act: { url?: string } }).act.url));

scenario("youtube:search-uses-this-orders-song", { invariants: false, world: { explorer: { wa: stuckWa }, brainWords: steerNoSite, searchTemplates: [YT_TPL] } }, async (w) => {
  await w.human.say(WA);
  await w.human.say(YT_WORDS);
  await w.idle();
  const searches = [...opens(w).filter((u) => u.includes("search_query")), ...typedOn(w, "youtube.test")];
  assert.ok(searches.length > 0, "YouTube was searched");
  assert.ok(searches.every((s) => /despacito/i.test(s)), `every YouTube search is this order's song (${JSON.stringify(searches)})`);
  assert.ok(!searches.some((s) => /(^|[=\s])hi($|[&\s])/i.test(s)), "the WhatsApp run's message never reached YouTube");
});
