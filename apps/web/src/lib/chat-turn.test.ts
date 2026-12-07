/**
 * M6 E2 (owner, 6 Dec 2026): "I will never give a new order in the chat. When I want a new order, I will open a new
 * chat. ... It should never ask me if it is a new order or the same thing. In one chat there is only one conversation
 * and one agent being built." So a chat message is one of three things, with no guessing:
 *   first: the chat has no task yet (the new-order path: routing, "I know this one", site check, learning);
 *   turn:  a run of THIS chat is open (hint / instruction for it);
 *   next:  this chat's last run ended (the next run of the same agent, same site, any time later).
 * Earlier rules (D-core1, review fixes 2, 4, 5, 6) that still hold are kept below.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as turnModule from "./chat-turn";
import { nextRunSite } from "./chat-turn";
import { chatTurn, followUpGuide, keptGoal, NOT_KEPT, siteStartUrl } from "./chat-turn";

const now = new Date("2026-12-06T10:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms);
const DAY = 24 * 60 * 60_000;
const task = (o: Partial<{ status: "open" | "done"; site: string | null; goal: string; updatedAt: Date; runId: string | null }> = {}) =>
  ({ status: "done" as const, site: "web.whatsapp.com", goal: "text \"orchesh hi\" to chinnu on whatsapp", updatedAt: ago(60_000), runId: "r1", ...o });

test("E2: a chat with no task yet: the message is the first order", () => {
  assert.deepEqual(chatTurn({ text: "send hi to chinnu on whatsapp", task: null, chatRun: null }), { kind: "first" });
  assert.deepEqual(chatTurn({ text: "anything", hosts: ["amazon.in"], task: null, chatRun: null }), { kind: "first" });
});

test("E2: a message while this chat's run is open is a turn of that run", () => {
  for (const status of ["queued", "running", "waiting_human", "paused", "ready_to_submit"] as const) {
    assert.deepEqual(chatTurn({ text: "search chinnu now", task: task(), chatRun: { id: "r1", status } }), { kind: "turn", runId: "r1" }, status);
  }
});

test("E2: '/new hi' is ordinary text: a turn of the open run, the next run after it ended, never a new chat", () => {
  assert.deepEqual(chatTurn({ text: "/new hi", task: task(), chatRun: { id: "r1", status: "running" } }), { kind: "turn", runId: "r1" });
  const t = chatTurn({ text: "/new hi", task: task(), chatRun: { id: "r1", status: "done" } });
  assert.equal(t.kind, "next");
  assert.deepEqual(chatTurn({ text: "new order: buy milk", task: null, chatRun: null }), { kind: "first" });
});

test("E2: after this chat's run ended the message is the next run on the same site, any time later", () => {
  for (const updatedAt of [ago(60_000), ago(31 * 60_000), ago(30 * DAY)]) {
    const t = chatTurn({ text: "search chinnu now", task: task({ updatedAt }), chatRun: { id: "r1", status: "done" } });
    assert.deepEqual(t, { kind: "next", site: "web.whatsapp.com", prevGoal: task().goal, newSite: false });
  }
  // An open task whose run is gone (deleted) is next too: there is nothing to take a turn.
  assert.equal(chatTurn({ text: "go on", task: task({ status: "open", runId: null }), chatRun: null }).kind, "next");
});

test("E2: the next run that names another host starts there (the named host is the start page), still in this chat", () => {
  const t = chatTurn({ text: "now search on amazon.in", hosts: ["amazon.in"], task: task(), chatRun: { id: "r1", status: "stopped" } });
  assert.deepEqual(t, { kind: "next", site: "amazon.in", prevGoal: task().goal, newSite: true });
  // The same site (or a subdomain of it) stays on the task's site and its open tab.
  const same = chatTurn({ text: "open whatsapp.com and search", hosts: ["whatsapp.com"], task: task(), chatRun: { id: "r1", status: "done" } });
  assert.deepEqual(same, { kind: "next", site: "web.whatsapp.com", prevGoal: task().goal, newSite: false });
  const local = chatTurn({ text: "x", hosts: ["localhost"], task: task({ site: "http://localhost:4000" }), chatRun: null });
  assert.deepEqual(local, { kind: "next", site: "http://localhost:4000", prevGoal: task().goal, newSite: false });
});

test("E2: a task with no site yet: next with no site (startTraining finds it, as the first order did)", () => {
  assert.deepEqual(chatTurn({ text: "go", task: task({ site: null }), chatRun: null }), { kind: "next", site: null, prevGoal: task().goal, newSite: false });
});

test("E2: the guessing helpers are gone (no /new, no 30-minute window)", () => {
  for (const name of ["isNewTask", "newTaskText", "FOLLOW_UP_MS"]) assert.equal(name in turnModule, false, name);
});

test("fix 2: a queued run the extension never picked up takes no turn: the message is the next run", () => {
  const t = chatTurn({ text: "hello", task: task({ status: "open" }), chatRun: { id: "r1", status: "queued", unstarted: true } });
  assert.equal(t.kind, "next");
  assert.deepEqual(chatTurn({ text: "hello", task: task(), chatRun: { id: "r1", status: "queued", unstarted: false } }), { kind: "turn", runId: "r1" });
});

test("D1: the goal is kept as the user's words, or '(not kept)' when it looks like PII or a secret", () => {
  assert.equal(keptGoal("  send   hi to chinnu ", false), "send hi to chinnu");
  assert.equal(keptGoal("my pan is ABCDE1234F", true), NOT_KEPT);
  assert.equal(keptGoal("x".repeat(900), false).length, 500);
});

test("C1: the next run's guide names the earlier task as context; a goal not kept gives no context (R2)", () => {
  const g = followUpGuide("text \"orchesh hi\" to chinnu on whatsapp");
  assert.ok(g?.includes("text \"orchesh hi\" to chinnu on whatsapp"));
  assert.match(g!, /same chat/i);
  assert.equal(followUpGuide(NOT_KEPT), undefined);
  assert.equal(followUpGuide(""), undefined);
});

test("fix 6: the earlier goal is no context when a word run in it is a session value (R2)", () => {
  const values = new Set(["ravi kumar"]);
  const isValue = (w: string) => values.has(w.toLowerCase());
  assert.equal(followUpGuide("send hi to Ravi Kumar on whatsapp", isValue, "search chinnu"), undefined);
  assert.ok(followUpGuide("send hi to Ravi Kumar", isValue, "now call Ravi Kumar"));
  assert.ok(followUpGuide("send hi to chinnu", isValue, "search chinnu"));
});

test("C1: the next run's start page is the task's site (host or origin), https only", () => {
  assert.equal(siteStartUrl("web.whatsapp.com"), "https://web.whatsapp.com/");
  assert.equal(siteStartUrl("https://web.whatsapp.com"), "https://web.whatsapp.com/");
  assert.equal(siteStartUrl("http://localhost:4000"), "http://localhost:4000/"); // the dev simulator
  assert.equal(siteStartUrl("http://web.whatsapp.com"), undefined);
  assert.equal(siteStartUrl("localhost"), undefined);
  assert.equal(siteStartUrl("not a host!"), undefined);
});

test("D-core2-2g: a WhatsApp order in a YouTube chat is a new site (its own start page and tab), never the old pin", () => {
  const yt = { site: "youtube.test", newSite: false };
  assert.deepEqual(nextRunSite(yt, "whatsapp.test"), { site: "whatsapp.test", newSite: true });
  assert.deepEqual(nextRunSite({ site: "http://localhost:3999", newSite: false }, "whatsapp.test"), { site: "whatsapp.test", newSite: true });
  // The same site (or a subdomain), or no site in the order: the chat's site, the follow-up in its tab.
  assert.deepEqual(nextRunSite(yt, "www.youtube.test"), yt);
  assert.deepEqual(nextRunSite(yt, null), yt);
  // No chat site yet: the order's site.
  assert.deepEqual(nextRunSite({ site: null, newSite: false }, "whatsapp.test"), { site: "whatsapp.test", newSite: true });
  // A host the message itself names already decided (chatTurn): kept.
  const named = { site: "portal.test", newSite: true };
  assert.equal(nextRunSite(named, "whatsapp.test"), named);
});
