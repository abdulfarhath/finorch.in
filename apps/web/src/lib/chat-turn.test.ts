/**
 * M3 C1 (owner, 6 Dec 2026): "I asked it to send hi to Chinnu on WhatsApp ... then I asked it to search for Chinnu, and
 * now it asks me 'Where should I do this? google.com'." Every chat message was a new order (loop 11.3). Now one chat
 * is one conversation: a message while the chat's run is open is a TURN of that run; a message soon after the run
 * ended is a FOLLOW-UP on the same site (no routing, no site picker); "/new" starts a fresh task.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { chatTurn, FOLLOW_UP_MS, followUpGuide, isNewTask, keptGoal, NOT_KEPT, newTaskText, siteStartUrl } from "./chat-turn";

const now = new Date("2026-12-06T10:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms);
const task = (o: Partial<{ status: "open" | "done"; site: string | null; goal: string; updatedAt: Date }> = {}) =>
  ({ status: "done" as const, site: "web.whatsapp.com", goal: "text \"orchesh hi\" to chinnu on whatsapp", updatedAt: ago(60_000), ...o });

test("C1: a message while the chat's run is open is a turn of that run, never a new order", () => {
  for (const status of ["queued", "running", "waiting_human", "paused", "ready_to_submit"] as const) {
    assert.deepEqual(chatTurn({ text: "search chinnu now", active: { id: "r1", status }, task: { ...task(), runId: "r1" }, now }), { kind: "turn", runId: "r1" }, status);
  }
});

test("C1: the owner's case: 'search chinnu now' 1 minute after the WhatsApp run is a follow-up on web.whatsapp.com", () => {
  const t = chatTurn({ text: "search chinnu now", active: null, task: task(), now });
  assert.deepEqual(t, { kind: "follow_up", site: "web.whatsapp.com", prevGoal: task().goal });
});

test("C1: an open task is a follow-up too; after 30 minutes the next message is a new order", () => {
  assert.equal(chatTurn({ text: "next", active: null, task: task({ status: "open", updatedAt: ago(5 * FOLLOW_UP_MS) }), now }).kind, "follow_up");
  assert.equal(chatTurn({ text: "next", active: null, task: task({ updatedAt: ago(FOLLOW_UP_MS - 1000) }), now }).kind, "follow_up");
  assert.equal(chatTurn({ text: "next", active: null, task: task({ updatedAt: ago(FOLLOW_UP_MS + 1000) }), now }).kind, "new");
  assert.equal(chatTurn({ text: "next", active: null, task: null, now }).kind, "new");
  // No site known: a follow-up could not skip the site picker, so it is a new order.
  assert.equal(chatTurn({ text: "next", active: null, task: task({ site: null }), now }).kind, "new");
});

test("C1: '/new' and 'new order …' always start a fresh task, even with an open run", () => {
  for (const text of ["/new", "/new play a song on youtube", "  /NEW", "new order: buy milk"]) {
    assert.ok(isNewTask(text), text);
    assert.equal(chatTurn({ text, active: { id: "r1", status: "running" }, task: task(), now }).kind, "new", text);
  }
  for (const text of ["/news on bbc", "new to this", "search chinnu", "order a pant"]) assert.ok(!isNewTask(text), text);
  assert.equal(newTaskText("/new play a song on youtube"), "play a song on youtube");
  assert.equal(newTaskText("new order: buy milk"), "buy milk");
  assert.equal(newTaskText("/new"), "");
});

test("D1: the goal is kept as the user's words, or '(not kept)' when it looks like PII or a secret", () => {
  assert.equal(keptGoal("  send   hi to chinnu ", false), "send hi to chinnu");
  assert.equal(keptGoal("my pan is ABCDE1234F", true), NOT_KEPT);
  assert.equal(keptGoal("x".repeat(900), false).length, 500);
});

test("C1: the follow-up guide names the earlier task as context; a goal not kept gives no context (R2)", () => {
  const g = followUpGuide("text \"orchesh hi\" to chinnu on whatsapp");
  assert.ok(g?.includes("text \"orchesh hi\" to chinnu on whatsapp"));
  assert.match(g!, /same chat/i);
  assert.equal(followUpGuide(NOT_KEPT), undefined);
  assert.equal(followUpGuide(""), undefined);
});

test("C1: the follow-up's start page is the task's site (host or origin), https only", () => {
  assert.equal(siteStartUrl("web.whatsapp.com"), "https://web.whatsapp.com/");
  assert.equal(siteStartUrl("https://web.whatsapp.com"), "https://web.whatsapp.com/");
  assert.equal(siteStartUrl("http://localhost:4000"), "http://localhost:4000/"); // the dev simulator
  assert.equal(siteStartUrl("http://web.whatsapp.com"), undefined);
  assert.equal(siteStartUrl("localhost"), undefined);
  assert.equal(siteStartUrl("not a host!"), undefined);
});

// ── review fixes 2, 4, 5, 6 ─────────────────────────────────────────────────

const own = (o: Partial<{ status: "open" | "done"; site: string | null; goal: string; updatedAt: Date; runId: string | null }> = {}) =>
  ({ ...task({ status: "open", updatedAt: ago(5_000) }), runId: "r1", ...o });

test("fix 2: a queued run the extension never picked up is no turn: the message is a follow-up (or a new order)", () => {
  const unstarted = { id: "r1", status: "queued", unstarted: true };
  assert.deepEqual(chatTurn({ text: "hello", active: unstarted, task: own(), now }), { kind: "follow_up", site: "web.whatsapp.com", prevGoal: task().goal });
  assert.equal(chatTurn({ text: "hello", active: unstarted, task: null, now }).kind, "new");
  // A queued run that did start (or logged a step) is still a turn.
  assert.deepEqual(chatTurn({ text: "hello", active: { id: "r1", status: "queued", unstarted: false }, task: own(), now }), { kind: "turn", runId: "r1" });
});

test("fix 4: an open run that is not this chat's task (after 'new task') is busy, never a turn of the old chat's run", () => {
  const active = { id: "r1", status: "running" };
  assert.deepEqual(chatTurn({ text: "search chinnu", active, task: own(), now }), { kind: "turn", runId: "r1" });
  assert.deepEqual(chatTurn({ text: "search chinnu", active, task: null, now }), { kind: "busy", runId: "r1" });
  assert.deepEqual(chatTurn({ text: "search chinnu", active, task: own({ runId: "r0" }), now }), { kind: "busy", runId: "r1" });
  assert.deepEqual(chatTurn({ text: "search chinnu", active, task: own({ runId: null }), now }), { kind: "busy", runId: "r1" });
});

test("fix 5: a follow-up that names another site is a new order; the same site (or a subdomain of it) stays a follow-up", () => {
  const t = task();
  assert.equal(chatTurn({ text: "now search on amazon.in", hosts: ["amazon.in"], active: null, task: t, now }).kind, "new");
  assert.equal(chatTurn({ text: "open whatsapp.com and search", hosts: ["whatsapp.com"], active: null, task: t, now }).kind, "follow_up");
  assert.equal(chatTurn({ text: "go on", hosts: [], active: null, task: t, now }).kind, "follow_up");
  const local = task({ site: "http://localhost:4000" });
  assert.equal(chatTurn({ text: "x", hosts: ["localhost"], active: null, task: local, now }).kind, "follow_up");
  assert.equal(chatTurn({ text: "x", hosts: ["gmail.com"], active: null, task: local, now }).kind, "new");
});

test("fix 6: the earlier goal is no follow-up context when a word run in it is a session value (R2)", () => {
  const values = new Set(["ravi kumar"]);
  const isValue = (w: string) => values.has(w.toLowerCase());
  assert.equal(followUpGuide("send hi to Ravi Kumar on whatsapp", isValue, "search chinnu"), undefined);
  // A value the new order names itself is the explorer's goal already (same rule as a hint, L1).
  assert.ok(followUpGuide("send hi to Ravi Kumar", isValue, "now call Ravi Kumar"));
  assert.ok(followUpGuide("send hi to chinnu", isValue, "search chinnu"));
});
