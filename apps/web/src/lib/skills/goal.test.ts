import assert from "node:assert/strict";
import { test } from "node:test";
import { GOAL_KINDS, zRecipe, zSkillGoal, type Recipe, type RecipeStep, type SkillGoal } from "@orchesh/shared";
import { ROUTE_ACTIONS } from "../route-skill-check";
import { deriveGoal, GOAL_HINT_HEADING, goalHintText, pickGoal, planKnown } from "./goal";

const ID = "0193b1c2-0000-7000-8000-0000000000aa";

// A WhatsApp-like send, as a learning run saves it (format 4: templates, value names, the site's own labels).
const wa: Recipe = {
  format: 4, name: "Message on WhatsApp", domains: ["web.whatsapp.com"], questions: [],
  params: [{ name: "contact", type: "text", required: true }, { name: "message", type: "text", required: true }],
  start: { url: "https://web.whatsapp.com/", url_pattern: "https://web.whatsapp.com/*", reset: "reload" },
  pages: { p1: { url_pattern: "https://web.whatsapp.com/*", landmarks: [] }, p2: { url_pattern: "https://web.whatsapp.com/*", landmarks: [] } },
  steps: [
    { id: "s01", intent: "Search {contact} in Search or start new chat", page: "p1", op: "TYPE", value: "session.contact", kind: "search", target: { role: "textbox", label: ["Search or start new chat"] }, expect: {} },
    { id: "s02", intent: "Open the chat of {contact}", page: "p1", op: "CLICK", kind: "open_item", target: { role: "row", label: ["{contact}"], name: "{contact}" }, expect: {} },
    { id: "s03", intent: "Type the message", page: "p2", op: "TYPE", value: "session.message", kind: "type", target: { role: "textbox", label: ["Type a message"] }, expect: {} },
    { id: "s04", intent: "Click Send", page: "p2", gate: "SUBMIT", by: "gate", kind: "send", target: { role: "button", label: ["Send"] } },
  ] as RecipeStep[],
};

test("goal derivation: kind from the order action, value names, one site-free line per step, by code", () => {
  assert.equal(zRecipe.safeParse(wa).success, true, JSON.stringify(zRecipe.safeParse(wa).error?.issues));
  const g = deriveGoal(wa, "send_message", ID)!;
  assert.ok(g, "a goal is made");
  assert.equal(zSkillGoal.safeParse(g).success, true);
  assert.equal(g.kind, "send_message");
  assert.equal(g.id, ID);
  assert.deepEqual(g.params, ["session.contact", "session.message"]);
  assert.deepEqual(g.outline, [
    "Open the site where the task is done", "find the search box and enter {contact}", "open the result that matches {contact}",
    "enter {message} in its field", "press send", "check the result shows on the page",
  ]);
  const text = JSON.stringify(g).toLowerCase();
  for (const site of ["whatsapp", "search or start new chat", "type a message"]) assert.ok(!text.includes(site), `no site word or label: ${site}`);
});

test("goal derivation: an unknown action is `other`; repeated steps fold; gates are the user's in plain words; no value ever", () => {
  const steps: RecipeStep[] = [
    { id: "a1", intent: "Click Next", page: "p", op: "CLICK", target: { role: "button", label: ["Next"] }, expect: {} },
    { id: "a2", intent: "Click Continue", page: "p", op: "CLICK", target: { role: "button", label: ["Continue"] }, expect: {} },
    { id: "a3", intent: "Type the captcha", page: "p", gate: "CAPTCHA", by: "gate" },
    { id: "a4", intent: "Choose the state", page: "p", op: "SELECT", value: "session.state", target: { role: "combobox", label: ["State"] }, expect: {} },
  ];
  const g = deriveGoal({ domains: ["portal.gov.in"], steps }, "something", ID)!;
  assert.equal(g.kind, "other");
  assert.deepEqual(g.outline, ["Open the site where the task is done", "press the control that moves the task on", "the user does the captcha step", "choose {state}", "check the result shows on the page"]);
  assert.deepEqual(g.params, ["session.state"]);
});

test("GOAL_KINDS are the router's order actions (one closed list)", () => {
  assert.deepEqual([...GOAL_KINDS], [...ROUTE_ACTIONS]);
});

test("the hint text: labelled as another site's outline, the live page wins, value NAMES only", () => {
  const g = deriveGoal(wa, "send_message", ID)!;
  const hint = goalHintText(g);
  assert.ok(hint.startsWith(GOAL_HINT_HEADING));
  assert.equal(GOAL_HINT_HEADING, "How this kind of task went on another site (outline only; the live page wins):");
  assert.match(hint, /^2\. find the search box and enter session\.contact$/m);
  assert.match(hint, /^4\. enter session\.message in its field$/m);
  assert.doesNotMatch(hint, /whatsapp|\{/i);
  assert.deepEqual(planKnown(g.outline).slice(0, 3), [GOAL_HINT_HEADING, "Open the site where the task is done", "find the search box and enter the contact"]);
  assert.deepEqual(planKnown(undefined), []);
});

const saved = (id: string, sites: string[], goal: Partial<SkillGoal> & Pick<SkillGoal, "kind">, name = "a skill") =>
  ({ subagentId: id, name, description: null, sites, goal: { v: 1 as const, id: goal.id ?? `00000000-0000-7000-8000-${id.padStart(12, "0")}`, params: [], outline: ["press send"], ...goal } });

test("matching by goal across hosts: same kind, another host; none when the host has its own way, or the kind differs", () => {
  const waSkill = saved("1", ["web.whatsapp.com"], { kind: "send_message" }, "Message on WhatsApp");
  const order = "message chinnu saying hi on telegram";
  assert.equal(pickGoal([waSkill], { action: "send_message", host: "web.telegram.org", order })?.subagentId, "1", "the goal is reused on a new host");
  assert.equal(pickGoal([waSkill], { action: "send_message", host: "whatsapp.com", order }), null, "the host already has a way (subdomain counts)");
  assert.equal(pickGoal([waSkill], { action: "play", host: "web.telegram.org", order }), null, "another kind");
  assert.equal(pickGoal([waSkill], { action: "other", host: "web.telegram.org", order }), null, "`other` never matches");
  assert.equal(pickGoal([waSkill], { action: undefined, host: "web.telegram.org", order }), null);
  // Two site ways of ONE goal (same id) are one goal: no ambiguity.
  const tg = saved("2", ["web.telegram.org"], { kind: "send_message", id: waSkill.goal.id }, "Message on Telegram");
  assert.equal(pickGoal([waSkill, tg], { action: "send_message", host: "signal.org", order })?.goal.id, waSkill.goal.id);
});

test("matching by goal: two goals of a kind pick the nearer one by the order's words, or none when it is a toss-up", () => {
  const msg = saved("1", ["web.whatsapp.com"], { kind: "send_message", outline: ["enter the message in its field", "press send"] }, "Message a contact");
  const mail = saved("2", ["mail.test"], { kind: "send_message", outline: ["open the invoice", "attach the file", "press send"] }, "Send the monthly invoice");
  assert.equal(pickGoal([msg, mail], { action: "send_message", host: "signal.org", order: "send the monthly invoice to ravi" })?.subagentId, "2");
  const a = saved("3", ["a.test"], { kind: "search", outline: ["find the search box and search"] }, "search");
  const b = saved("4", ["b.test"], { kind: "search", outline: ["find the search box and search"] }, "search");
  assert.equal(pickGoal([a, b], { action: "search", host: "c.test", order: "search" }), null, "a toss-up gives no hint");
});
