/** M4 W1: consecutive messages from the same side form one group. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { groupBySide } from "./groups";

const m = (id: string, role: "user" | "assistant") => ({ id, role });

test("an empty thread has no groups", () => {
  assert.deepEqual(groupBySide([]), []);
});

test("consecutive messages of one side share a group; a side change starts a new one", () => {
  const g = groupBySide([m("a", "user"), m("b", "user"), m("c", "assistant"), m("d", "assistant"), m("e", "assistant"), m("f", "user")]);
  assert.deepEqual(g.map((x) => [x.side, x.key, x.items.map((i) => i.id)]), [
    ["you", "a", ["a", "b"]],
    ["agent", "c", ["c", "d", "e"]],
    ["you", "f", ["f"]],
  ]);
});

test("order is kept and every message is in exactly one group", () => {
  const list = [m("1", "assistant"), m("2", "user"), m("3", "assistant"), m("4", "assistant")];
  const g = groupBySide(list);
  assert.deepEqual(g.flatMap((x) => x.items), list);
  assert.deepEqual(g.map((x) => x.side), ["agent", "you", "agent"]);
});

// M8 F5: a hint (or a new hand-off of the same run) replaces the run's earlier your-turn card: only the newest shows.
import { latestTurnsOnly } from "./groups";

const turn = (id: string, runId: string) => ({ id, role: "assistant" as const, card: { t: "your_turn", data: { runId } } });
const text = (id: string, role: "user" | "assistant" = "assistant") => ({ id, role, card: { t: "text", data: { markdown: id } } });

test("F5: only the newest your_turn card of each run is shown; other cards stay", () => {
  const thread = [turn("a", "r1"), text("hint", "user"), text("got it"), turn("b", "r1"), turn("c", "r2"), text("x")];
  assert.deepEqual(latestTurnsOnly(thread).map((m) => m.id), ["hint", "got it", "b", "c", "x"]);
});

test("F5: a thread without your_turn cards is unchanged; a card without run id stays", () => {
  const thread = [text("1"), text("2", "user"), { id: "n", role: "assistant" as const, card: { t: "your_turn", data: {} } }];
  assert.deepEqual(latestTurnsOnly(thread).map((m) => m.id), ["1", "2", "n"]);
});

// M9 H4 (owner, 6 Dec: a your-turn card and an other-chat card kept live buttons after they were used).
import { cardRunIds, quietCards, quietLine } from "./groups";

const card = (id: string, t: string, data: unknown, role: "user" | "assistant" = "assistant") => ({ id, role, card: { t, data } });
const yt = (id: string, runId: string) => card(id, "your_turn", { runId, stepNo: 2, kind: "OTHER", instructions: ["x"] });
const other = (id: string, runId: string) =>
  card(id, "text", { markdown: "Your other chat is still working: search chinnu.", otherChat: { runId, chatId: "c2", taskText: "hi" } });

test("H4: a your_turn card stays live while its run waits on it", () => {
  assert.equal(quietCards([yt("a", "r1")], { r1: "waiting_human" }).size, 0);
  assert.equal(quietCards([yt("a", "r1")], { r1: "paused" }).size, 0);
  assert.equal(quietCards([yt("a", "r1")], {}).size, 0, "status unknown: keep the buttons");
});

test("H4: a your_turn card goes quiet when the run moved on, ended, or posted a later card", () => {
  assert.equal(quietCards([yt("a", "r1")], { r1: "running" }).get("a"), "done");
  assert.equal(quietCards([yt("a", "r1")], { r1: "ready_to_submit" }).get("a"), "done");
  for (const end of ["done", "failed", "stopped"]) assert.equal(quietCards([yt("a", "r1")], { r1: end }).get("a"), "done");
  const later = [yt("a", "r1"), card("m", "missing_data", { runId: "r1" })];
  assert.equal(quietCards(later, { r1: "waiting_human" }).get("a"), "done");
});

test("H4: a later card of ANOTHER run, a user line, or the no-change question keeps the your_turn card live", () => {
  const list = [
    yt("a", "r1"), card("p", "run_progress", { runId: "r2" }), card("u", "text", { markdown: "hi" }, "user"),
    card("q", "text", { markdown: "Continue anyway?", doneAsk: { runId: "r1" } }),
  ];
  assert.equal(quietCards(list, { r1: "waiting_human" }).has("a"), false);
});

test("H4: the other-chat card goes quiet once the chat went on or the other run ended", () => {
  assert.equal(quietCards([other("o", "r9")], { r9: "running" }).size, 0);
  assert.equal(quietCards([other("o", "r9"), card("p", "run_progress", { runId: "r1" })], { r9: "running" }).get("o"), "past");
  assert.equal(quietCards([other("o", "r9"), card("u", "text", { markdown: "again" }, "user")], {}).get("o"), "past");
  assert.equal(quietCards([other("o", "r9")], { r9: "stopped" }).get("o"), "past");
  assert.equal(quietCards([other("o", "r9")], { r9: "waiting_human" }).size, 0);
});

test("H4: the quiet line is one short line, no buttons; the other-chat line is past tense", () => {
  assert.equal(quietLine(yt("a", "r1"), "done"), "done ✓");
  assert.equal(quietLine(other("o", "r9"), "past"), "Your other chat was busy: search chinnu.");
  assert.equal(quietLine(card("x", "text", { markdown: "odd" }), "past"), "Your other chat was busy.");
});

test("H4: cardRunIds lists the runs of your_turn and other-chat cards once each", () => {
  const list = [yt("a", "r1"), yt("b", "r1"), other("o", "r9"), card("p", "run_progress", { runId: "r2" })];
  assert.deepEqual(cardRunIds(list).sort(), ["r1", "r9"]);
});

test("6 Dec: a paused card goes quiet when its run went on; it stays while paused or after the run ended", () => {
  const er = (id: string, runId: string) => card(id, "error", { code: "UNKNOWN", message: "x", runId, canRetry: true });
  assert.equal(quietCards([er("e", "r1")], { r1: "paused" }).size, 0);
  assert.equal(quietCards([er("e", "r1")], { r1: "failed" }).size, 0, "it says why the run stopped");
  assert.equal(quietCards([er("e", "r1")], { r1: "waiting_human" }).get("e"), "resumed");
  assert.equal(quietCards([er("e", "r1"), card("p", "run_progress", { runId: "r1" })], { r1: "paused" }).get("e"), "resumed");
  assert.equal(quietLine(er("e", "r1"), "resumed"), "Paused for a moment, then went on.");
  assert.deepEqual(cardRunIds([er("e", "r1")]), ["r1"]);
});

// M10 I7 (owner: "like Claude Code"): at most one primary button in the whole thread: the newest card that needs the user.
import { actionable, newestActionable } from "./groups";

test("I7: actionable: cards that ask the user for something; text only with buttons", () => {
  for (const t of ["your_turn", "field_review", "missing_data", "error", "rule_confirm"]) assert.ok(actionable({ t, data: {} }), t);
  assert.equal(actionable({ t: "run_progress", data: { runId: "r" } }), false);
  assert.equal(actionable({ t: "text", data: { markdown: "hi" } }), false);
  assert.ok(actionable({ t: "text", data: { markdown: "x", otherChat: { runId: "r" } } }));
  assert.ok(actionable({ t: "text", data: { markdown: "x", pageLoad: { runId: "r" } } }));
  assert.ok(actionable({ t: "text", data: { markdown: "x", doneAsk: { runId: "r" } } }));
  assert.ok(actionable({ t: "text", data: { markdown: "x", known: { subagentId: "s" } } }));
  assert.ok(actionable({ t: "text", data: { markdown: "x", memory: { memoryId: "m", ask: "keep" } } }));
  assert.equal(actionable({ t: "text", data: { markdown: "x", memory: { memoryId: "m", ask: "forget" } } }), false);
  assert.ok(actionable({ t: "text", data: { markdown: "x", buttons: [{ label: "yes", action: "yes" }] } }));
  assert.equal(actionable({ t: "text", data: { markdown: "x", buttons: [] } }), false);
  assert.ok(actionable({ t: "result", data: { runId: "r", summary: "s", save: { name: "n" } } }));
  assert.equal(actionable({ t: "result", data: { runId: "r", summary: "s" } }), false);
});

test("I7: newestActionable: the last actionable assistant card that is not quiet", () => {
  const list = [yt("a", "r1"), card("m", "missing_data", { runId: "r1" }), card("p", "run_progress", { runId: "r1" }), card("u", "text", { markdown: "ok" }, "user")];
  assert.equal(newestActionable(list, new Map()), "m");
  assert.equal(newestActionable(list, new Map([["m", "saved" as const]])), "a");
  assert.equal(newestActionable([card("p", "run_progress", { runId: "r1" })], new Map()), null);
});

test("I4: a missing_data card goes quiet when its run went on, posted a later card, or ended", () => {
  const md = (id: string, runId: string) => card(id, "missing_data", { runId, items: [{ key: "session.x", label: "X", type: "text" }] });
  assert.equal(quietCards([md("m", "r1")], { r1: "waiting_human" }).size, 0);
  assert.equal(quietCards([md("m", "r1")], {}).size, 0, "status unknown: keep the input");
  assert.equal(quietCards([md("m", "r1")], { r1: "running" }).get("m"), "saved");
  assert.equal(quietCards([md("m", "r1"), yt("y", "r1")], { r1: "waiting_human" }).get("m"), "saved");
  assert.equal(quietCards([md("m", "r1")], { r1: "stopped" }).get("m"), "closed");
  assert.equal(quietLine(md("m", "r1"), "saved"), "saved ✓");
  assert.equal(quietLine(md("m", "r1"), "closed"), "not needed any more");
  assert.deepEqual(cardRunIds([md("m", "r1")]), ["r1"]);
});

import { quietCards as quietM12, quietLine as quietLineM12 } from "./groups";

test("M12 J8: an ask_choice card goes quiet (the question only, no options) once the user answered", () => {
  const choice = {
    id: "c", role: "assistant" as const,
    card: { t: "text", data: { markdown: "Two chats match chinnu. Which one?\n\nOr type your answer.", buttons: [{ label: "A", action: { type: "say", text: "A" } }, { label: "B", action: { type: "say", text: "B" } }] } },
  };
  const said = { id: "u", role: "user" as const, card: { t: "text", data: { markdown: "A" } } };
  assert.equal(quietM12([choice], {}).has("c"), false, "still open: the options stay");
  const q = quietM12([choice, said], {});
  assert.equal(q.get("c"), "answered");
  assert.equal(quietLineM12(choice, "answered"), "Two chats match chinnu. Which one?");
  const stop = { ...choice, card: { t: "text", data: { markdown: "Paused.", buttons: [{ label: "stop", action: { type: "run_stop", runId: "r" } }] } } };
  assert.equal(quietM12([stop, said], {}).has("c"), false, "a brain [stop] button is not a choice");
});

test("D-startcard1: the chat-start card goes quiet once the user typed on; a picked one is not a choice (it shows its own line)", () => {
  const card = {
    id: "w", role: "assistant" as const,
    card: { t: "text", data: { markdown: "How should I do this?", buttons: [{ label: "Use my Chrome", action: { type: "where_pick", where: "local" } }, { label: "Use the live browser", action: { type: "where_pick", where: "server" } }], where: { pick: "local" } } },
  };
  const said = { id: "u", role: "user" as const, card: { t: "text", data: { markdown: "something else" } } };
  assert.equal(quietM12([card], {}).has("w"), false, "open: its buttons stay");
  assert.equal(quietM12([card, said], {}).get("w"), "answered");
  const picked = { ...card, card: { ...card.card, data: { ...card.card.data, where: { pick: "local", picked: "server" } } } };
  assert.equal(quietM12([picked, said], {}).has("w"), false, "picked: its own one line, not the question");
});

test("J11: a result with [Save] asks; after Save (\"Saved as …\") it no longer does", () => {
  const save = { draftSkillId: "d", name: "x", agentId: "a" };
  assert.equal(actionable({ t: "result", data: { save } }), true);
  assert.equal(actionable({ t: "result", data: { save, facts: { savedAs: null } } }), true);
  assert.equal(actionable({ t: "result", data: { save, facts: { savedAs: "Message chinnu" } } }), false);
});

// D-rev18 (2): the chat's live line prefers the newest line that waits for the user, so a newer streaming run does not
// hide a run that needs you.
import { shownLiveLine } from "./groups";

test("D-rev18: live line: the newest waiting line wins over a newer working line; else the newest line", () => {
  const l = (runId: string, status: string) => ({ runId, status, line: `${runId} ${status}` });
  assert.equal(shownLiveLine([]), null);
  assert.equal(shownLiveLine([l("a", "running"), l("b", "running")])?.runId, "b");
  assert.equal(shownLiveLine([l("a", "waiting_human"), l("b", "running")])?.runId, "a");
  assert.equal(shownLiveLine([l("a", "paused"), l("b", "ready_to_submit"), l("c", "running")])?.runId, "b");
});
