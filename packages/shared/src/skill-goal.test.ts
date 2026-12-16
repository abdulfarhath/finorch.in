import assert from "node:assert/strict";
import { test } from "node:test";
import { goalLeak, hostWords, lineProblem, zSkillGoal, type SkillGoal } from "./skill-goal.ts";
import type { Recipe } from "./schemas.ts";

const ID = "0193b1c2-0000-7000-8000-000000000001";
const good: SkillGoal = {
  v: 1, id: ID, kind: "send_message", params: ["session.contact", "session.message"],
  outline: ["Open the site where the task is done", "find the search box and enter {contact}", "open the result that matches {contact}", "enter {message} in its field", "press send", "check the result shows on the page"],
};

test("goal.json: a site-free goal parses", () => {
  const r = zSkillGoal.safeParse(good);
  assert.equal(r.success, true, JSON.stringify(r.error?.issues));
});

test("goal.json refuses hosts and links", () => {
  for (const line of ["open web.whatsapp.com", "go to https://youtube.com/", "open youtube.com and search", "open the page / then search"]) {
    assert.equal(zSkillGoal.safeParse({ ...good, outline: [line] }).success, false, line);
  }
});

test("goal.json refuses values: digits, quotes, addresses, a value in a slot it does not declare", () => {
  for (const line of ["enter 9876543210 in its field", "type \"hi chinnu\"", "mail ravi@example.com", "enter ABCDE1234F", "search for ‘lofi beats’"]) {
    assert.equal(zSkillGoal.safeParse({ ...good, outline: [line] }).success, false, line);
  }
  assert.equal(zSkillGoal.safeParse({ ...good, outline: ["enter {amount} in its field"] }).success, false, "a slot that is not a param");
  assert.equal(zSkillGoal.safeParse({ ...good, params: ["chinnu"] }).success, false, "a param that is not a session.* name");
  assert.equal(zSkillGoal.safeParse({ ...good, params: ["session.contact", "session.contact", "session.message"] }).success, false, "twice");
});

test("goal.json refuses a site's own labels (Title Case words, form codes) and unknown kinds or keys", () => {
  for (const line of ["press Add to Basket", "open the GSTR-1 tile", "click the Search Or Start New Chat box"]) {
    assert.ok(lineProblem(line), line);
    assert.equal(zSkillGoal.safeParse({ ...good, outline: [line] }).success, false, line);
  }
  assert.equal(zSkillGoal.safeParse({ ...good, kind: "play_media" }).success, false);
  assert.equal(zSkillGoal.safeParse({ ...good, host: "a.test" }).success, false, "strict: no extra key");
  assert.equal(zSkillGoal.safeParse({ ...good, outline: [] }).success, false);
});

const recipe = (over: Partial<Recipe> = {}): Pick<Recipe, "domains" | "steps" | "params"> => ({
  domains: ["web.whatsapp.com"],
  params: [{ name: "contact", type: "text", required: true }, { name: "message", type: "text", required: true }],
  steps: [
    { id: "s01", intent: "Search {contact}", page: "p1", op: "TYPE", value: "session.contact", target: { role: "textbox", label: ["Search or start new chat"] }, expect: {} },
    { id: "s02", intent: "Type the message", page: "p2", op: "TYPE", value: "session.message", target: { role: "textbox", label: ["Type a message"] }, expect: {} },
  ],
  ...over,
});

test("goalLeak: the goal against its own recipe (host words, two-word labels, value names it does not take)", () => {
  assert.equal(goalLeak(good, recipe()), null);
  assert.match(goalLeak({ ...good, outline: ["open whatsapp and find the chat"] }, recipe()) ?? "", /names the site/);
  assert.match(goalLeak({ ...good, outline: ["click in the type a message box"] }, recipe()) ?? "", /label/);
  assert.match(goalLeak({ ...good, params: ["session.amount"] }, recipe()) ?? "", /not a value/);
  assert.deepEqual(hostWords("web.whatsapp.com"), ["whatsapp"]);
  assert.deepEqual(hostWords("services.gst.gov.in"), ["services", "gst"]);
  assert.deepEqual(hostWords("music.youtube.com"), ["music", "youtube"]);
});
