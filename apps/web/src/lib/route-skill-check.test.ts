// D-rev21: code checks the route_skill answer (A7): real id, the order's site is the skill's site, same action.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRoutePick, orderHost, type RouteSkillEntry } from "./route-skill-check.ts";

const WA: RouteSkillEntry = { id: "s1", agentId: "a1", name: "message a contact", agent: "WhatsApp", sites: ["web.whatsapp.com"], params: ["session.contact", "session.message"] };

test("D-rev21: a pick of the same action on the skill's site is kept", () => {
  const r = checkRoutePick({ skill_id: "s1", site: "web.whatsapp.com", order_action: "send_message", skill_action: "send_message" }, [WA]);
  assert.equal(r.skill?.id, "s1");
  assert.equal(r.site, "web.whatsapp.com");
});

test("D-rev21: an unknown id, another site, no site or another action is never a pick", () => {
  const base = { skill_id: "s1", site: "web.whatsapp.com", order_action: "send_message", skill_action: "send_message" } as const;
  assert.equal(checkRoutePick({ ...base, skill_id: "s9" }, [WA]).skill, null, "not in the real list");
  assert.equal(checkRoutePick({ ...base, site: "signal.org" }, [WA]).skill, null, "send hi to ravi on signal");
  assert.equal(checkRoutePick({ ...base, site: "none" }, [WA]).skill, null);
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

test("D-rev21: an order with no site is checked against the chat's site only", () => {
  const out = { skill_id: "s1", site: "none", order_action: "send_message", skill_action: "send_message" } as const;
  assert.equal(checkRoutePick(out, [WA], "web.whatsapp.com").skill?.id, "s1");
  assert.equal(checkRoutePick(out, [WA], "web.whatsapp.com").site, null, "the order's own site stays none");
  assert.equal(checkRoutePick(out, [WA], "youtube.com").skill, null);
  assert.equal(checkRoutePick(out, [WA]).skill, null, "a new chat with no site: no pick");
});
