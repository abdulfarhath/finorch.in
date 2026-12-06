// D-rev21: code checks the route_skill answer (A7): real id, the order's site is the skill's site, same action.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRoutePick, orderHost, type RouteSkillEntry } from "./route-skill-check.ts";

const WA: RouteSkillEntry = { id: "s1", agentId: "a1", name: "message a contact", agent: "WhatsApp", sites: ["web.whatsapp.com"], params: ["session.contact", "session.message"] };

test("D-rev21: a pick of the same action on the skill's site is kept", () => {
  const r = checkRoutePick({ skill_id: "s1", site: "web.whatsapp.com", order_action: "send_message", skill_action: "send_message", previous_action: "other" }, [WA]);
  assert.equal(r.skill?.id, "s1");
  assert.equal(r.site, "web.whatsapp.com");
});

test("D-rev21: an unknown id, another site, no site or another action is never a pick", () => {
  const base = { skill_id: "s1", site: "web.whatsapp.com", order_action: "send_message", skill_action: "send_message", previous_action: "other" } as const;
  assert.equal(checkRoutePick({ ...base, skill_id: "s9" }, [WA]).skill, null, "not in the real list");
  assert.equal(checkRoutePick({ ...base, site: "signal.org" }, [WA]).skill, null, "send hi to ravi on signal");
  assert.equal(checkRoutePick({ ...base, order_action: "pay" }, [WA]).skill, null, "send money to ravi");
  assert.equal(checkRoutePick({ ...base, order_action: "send_email", skill_action: "send_email" }, [WA]).skill?.id, "s1",
    "the model's two actions agree, so code keeps it (the site and id still hold)");
  assert.equal(checkRoutePick({ ...base, order_action: "other", skill_action: "other" }, [WA]).skill, null);
});

test("D-rev21: the order's site is a plain host or null", () => {
  assert.equal(orderHost("none"), null);
  assert.equal(orderHost("https://www.YouTube.com/watch?v=1"), "youtube.com");
  assert.equal(orderHost("signal.org"), "signal.org");
  assert.equal(orderHost("check amazon"), null);
});

test("D-rev26: an order with no site: the chat's site first, else the action decides (the skill's site)", () => {
  const out = { skill_id: "s1", site: "none", order_action: "send_message", skill_action: "send_message", previous_action: "play" } as const;
  assert.equal(checkRoutePick(out, [WA], "web.whatsapp.com").skill?.id, "s1");
  assert.equal(checkRoutePick(out, [WA], "web.whatsapp.com").site, null, "on the chat's own site the order's site stays none");
  // "message chinnu saying hi" in a YouTube chat: the WhatsApp skill does it, so WhatsApp is the site (a new tab).
  const yt = checkRoutePick(out, [WA], "youtube.com");
  assert.equal(yt.skill?.id, "s1");
  assert.equal(yt.site, "web.whatsapp.com");
  assert.equal(yt.askApp, false);
  assert.equal(checkRoutePick(out, [WA]).site, "web.whatsapp.com", "a new chat: the skill's site");
  // Another action than the skill's is still no pick.
  assert.equal(checkRoutePick({ ...out, order_action: "pay" }, [WA], "youtube.com").skill, null);
});

test("D-rev26: no site, no skill, and the action does not fit the chat's last order: ask which app", () => {
  const none = { skill_id: "none", site: "none", order_action: "send_message", skill_action: "other", previous_action: "play" } as const;
  assert.deepEqual(checkRoutePick(none, [], "youtube.com"), { skill: null, site: null, askApp: true });
  // A real follow-up on the same site ("now search X" after a song): no question, the chat's site goes on.
  assert.equal(checkRoutePick({ ...none, order_action: "play" }, [], "youtube.com").askApp, false);
  assert.equal(checkRoutePick({ ...none, order_action: "search" }, [], "youtube.com").askApp, false, "search goes on where the user plays");
  assert.equal(checkRoutePick({ ...none, previous_action: "other" }, [], "youtube.com").askApp, false, "an unknown last action: no question");
  assert.equal(checkRoutePick({ ...none, order_action: "other" }, [], "youtube.com").askApp, false);
  assert.equal(checkRoutePick(none, []).askApp, false, "a new chat: no last order");
  assert.equal(checkRoutePick({ ...none, site: "whatsapp.com" }, [], "youtube.com").askApp, false, "the order names its site");
});
