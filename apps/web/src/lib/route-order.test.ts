/**
 * CORE2-5 (SPEC-5 R-6, RN-1..RN-3): an order routes "known skill first": the chat's own skill (same intent, new
 * values) -> a known skill of the user -> learn. RN-2: a new skill goes under the chat's agent, else the agent of the
 * site, else the user is asked once. Pure: no DB, no AI.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { draftPlacement, placeSkill, routeOrder, type RouteSkill } from "./route-order";

const wa: RouteSkill = {
  subagentId: "s-wa", agentId: "a-msg", name: "WhatsApp message", goal: "message ravi saying hello on whatsapp",
  examples: [], keywords: [], sites: ["web.whatsapp.com"],
};
const yt: RouteSkill = {
  subagentId: "s-yt", agentId: "a-fun", name: "YouTube song", goal: "play husn song on youtube", examples: [], keywords: [],
  sites: ["www.youtube.com"],
};
const gst: RouteSkill = {
  subagentId: "s-gst", agentId: "a-gst", name: "GST return status", goal: "check gst return status", examples: [], keywords: [],
  sites: ["services.gst.gov.in"],
};
const all = [wa, yt, gst];

test("RN-3: the second matching order in a chat replays the chat's skill (no learning)", () => {
  const r = routeOrder("message chinnu saying hi on whatsapp", { agentId: "a-msg", subagentId: "s-wa" }, all);
  assert.deepEqual(r, { skillId: "s-wa", agentId: "a-msg", via: "chat" });
});

test("RN-1: the chat's skill wins over another saved skill that also fits", () => {
  const twin: RouteSkill = { ...wa, subagentId: "s-wa2", agentId: "a-other", name: "WhatsApp hello" };
  const r = routeOrder("message chinnu saying hi on whatsapp", { agentId: "a-msg", subagentId: "s-wa" }, [twin, wa]);
  assert.ok("skillId" in r && r.skillId === "s-wa" && r.via === "chat");
});

test("RN-1: a new chat with a known order replays the known skill", () => {
  const r = routeOrder("play kesariya song on youtube", null, all);
  assert.deepEqual(r, { skillId: "s-yt", agentId: "a-fun", via: "known" });
});

test("RN-1: an order of another kind in a chat that owns a skill goes to a known skill, not to the chat's skill", () => {
  const r = routeOrder("play kesariya song on youtube", { agentId: "a-msg", subagentId: "s-wa" }, all);
  assert.ok("skillId" in r && r.skillId === "s-yt" && r.via === "known");
});

test("RN-1: nothing fits = learn, under the chat's agent when it has one", () => {
  assert.deepEqual(routeOrder("order a blue pant on myntra", { agentId: "a-msg", subagentId: "s-wa" }, all), { learn: true, agentId: "a-msg" });
  assert.deepEqual(routeOrder("order a blue pant on myntra", null, all), { learn: true, agentId: null });
  assert.deepEqual(routeOrder("message chinnu saying hi on whatsapp", null, []), { learn: true, agentId: null });
});

test("a chat skill that is gone from the saved list is not replayed", () => {
  const r = routeOrder("message chinnu saying hi on whatsapp", { agentId: "a-msg", subagentId: "s-deleted" }, [yt]);
  assert.deepEqual(r, { learn: true, agentId: "a-msg" });
});

test("RN-2: a new skill goes under the chat's agent, never a word-overlap guess", () => {
  assert.deepEqual(placeSkill({ chatAgentId: "a-msg", siteAgentIds: ["a-other"] }), { agentId: "a-msg" });
});

test("RN-2: no chat agent = the one agent that already has skills on the site", () => {
  assert.deepEqual(placeSkill({ chatAgentId: null, siteAgentIds: ["a-msg", "a-msg"] }), { agentId: "a-msg" });
});

test("RN-2: no chat agent and no single site agent = ask once (with the site agents as choices)", () => {
  assert.deepEqual(placeSkill({ chatAgentId: null, siteAgentIds: [] }), { ask: [] });
  assert.deepEqual(placeSkill({ chatAgentId: null, siteAgentIds: ["a-1", "a-2", "a-1"] }), { ask: ["a-1", "a-2"] });
});

test("D-rev20: the chat's WhatsApp skill never replays an order for instagram", () => {
  const r = routeOrder("message chinnu saying hi on instagram", { agentId: "a-msg", subagentId: "s-wa" }, all);
  assert.deepEqual(r, { learn: true, agentId: "a-msg" });
});

test("D-rev20: a new site in the chat (turn.newSite) skips the chat's skill", () => {
  const r = routeOrder("message chinnu saying hi on whatsapp", { agentId: "a-msg", subagentId: "s-wa" }, all, { newSite: true });
  assert.ok("skillId" in r && r.via === "known", "it may still be a known skill (then the card asks)");
});

test("D-rev20 MARGIN: another skill that fits clearly better than the chat's own is not hidden by it", () => {
  const vague: RouteSkill = { ...wa, subagentId: "s-vague", name: "WhatsApp", goal: "message someone on whatsapp about the weekly report and the invoice" };
  const r = routeOrder("message ravi saying hello on whatsapp", { agentId: "a-x", subagentId: "s-vague" }, [vague, wa]);
  assert.ok("skillId" in r && r.skillId === "s-wa" && r.via === "known");
});

test("D-rev20 (review 8): no chat agent and 2+ site agents: the draft waits under one of them and the user is asked once", () => {
  assert.deepEqual(draftPlacement({ chatAgentId: null, siteAgentIds: ["a-1", "a-2"], userAgentIds: ["a-1", "a-2", "a-3"] }), { agentId: "a-1", ask: ["a-1", "a-2"] });
});

test("D-rev20 (review 8): no chat agent and no site agent: asked among the user's agents; never a new agent each time", () => {
  assert.deepEqual(draftPlacement({ chatAgentId: null, siteAgentIds: [], userAgentIds: ["a-9", "a-3"] }), { agentId: "a-9", ask: ["a-9", "a-3"] });
  assert.deepEqual(draftPlacement({ chatAgentId: null, siteAgentIds: [], userAgentIds: [] }), { create: true }, "the first agent only");
});

test("D-rev20 (review 8): a chat agent or one site agent places it at once (no question)", () => {
  assert.deepEqual(draftPlacement({ chatAgentId: "a-msg", siteAgentIds: ["a-1", "a-2"], userAgentIds: ["a-msg"] }), { agentId: "a-msg", ask: null });
  assert.deepEqual(draftPlacement({ chatAgentId: null, siteAgentIds: ["a-1", "a-1"], userAgentIds: ["a-1", "a-2"] }), { agentId: "a-1", ask: null });
});
