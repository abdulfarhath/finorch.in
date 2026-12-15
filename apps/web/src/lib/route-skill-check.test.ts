// D-rev21: code checks the route_skill answer (A7): real id, the order's site is the skill's site, same action.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkFit, checkRoutePick, orderHost, sameTaskOf, siteVerdict, type RouteSkillEntry } from "./route-skill-check.ts";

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

test("D-rev27: an order with no site: the chat's site first, else the ONE skill that does the action, on any site", () => {
  const out = { skill_id: "s1", site: "none", order_action: "send_message", skill_action: "send_message" } as const;
  assert.equal(checkRoutePick(out, [WA], "web.whatsapp.com").skill?.id, "s1");
  assert.equal(checkRoutePick(out, [WA], "web.whatsapp.com").site, null, "on the chat's own site the order's site stays none");
  const yt = checkRoutePick(out, [WA], "youtube.com", "play");
  assert.equal(yt.skill?.id, "s1", "message chinnu saying hi in a YouTube chat: the WhatsApp skill");
  assert.equal(yt.site, "web.whatsapp.com");
  assert.equal(yt.askApp, false);
  assert.equal(yt.action, "send_message", "the order's action is kept (stored with the run it starts)");
  assert.equal(checkRoutePick(out, [WA]).site, "web.whatsapp.com", "a new chat: the skill's site");
  assert.equal(checkRoutePick({ ...out, order_action: "pay" }, [WA], "youtube.com").skill, null);
});

test("D-rev27: no site and no skill: ask which app unless it is the chat's stored action (never a model guess)", () => {
  const none = { skill_id: "none", site: "none", order_action: "send_message", skill_action: "other" } as const;
  assert.deepEqual(checkRoutePick(none, [], "youtube.com", "play"), { skill: null, site: null, action: "send_message", askApp: true });
  assert.equal(checkRoutePick({ ...none, order_action: "play" }, [], "youtube.com", "play").askApp, false, "a real follow-up goes on");
  assert.equal(checkRoutePick({ ...none, order_action: "search" }, [], "youtube.com", "play").askApp, false, "search after play goes on");
  assert.equal(checkRoutePick(none, [], "youtube.com", null).askApp, true, "no stored action: unclear, ask");
  assert.equal(checkRoutePick({ ...none, order_action: "other" }, [], "youtube.com", "play").askApp, true, "an unclear action: ask");
  assert.equal(checkRoutePick(none, []).askApp, false, "a new chat: no site to type into");
  assert.equal(checkRoutePick({ ...none, site: "whatsapp.com" }, [], "youtube.com", "play").askApp, false, "the order names its site");
});

test("D-rev28: a follow-up of the chat's own action with no site stays on the chat's site (not another site's skill)", () => {
  const SPOTIFY: RouteSkillEntry = { id: "s2", agentId: "a2", name: "play a song", agent: "Spotify", sites: ["open.spotify.com"], params: ["session.song"] };
  const next = { skill_id: "s2", site: "none", order_action: "play", skill_action: "play" } as const;
  const r = checkRoutePick(next, [SPOTIFY], "youtube.com", "play");
  assert.equal(r.skill, null, "play the next one: stays on YouTube");
  assert.equal(r.site, null);
  assert.equal(r.askApp, false);
  // Another action than the chat's: the skill's site, as before.
  assert.equal(checkRoutePick({ ...next, order_action: "play", skill_action: "play" }, [SPOTIFY], "youtube.com", "send_message").skill?.id, "s2");
});

test("D-rev28: sameTaskOf: the brain's task action vs the run's stored one", () => {
  assert.equal(sameTaskOf("send_message", "send_message"), "same_task", "search the name first (for the message task)");
  assert.equal(sameTaskOf("play", "search"), "same_task");
  assert.equal(sameTaskOf("play", "send_message"), "order", "message chinnu saying hi while YouTube plays");
  assert.equal(sameTaskOf(null, "send_message"), "unknown", "no stored action");
  assert.equal(sameTaskOf("play", null), "unknown", "the brain gave none");
  assert.equal(sameTaskOf("play", "other"), "unknown");
});

test("D-rev32 (3): the brain's site by name: a known host's name, else unknown (ask); never skipped", () => {
  const known = ["web.whatsapp.com", "music.youtube.com", "youtube.com"];
  assert.equal(siteVerdict("whatsapp", "youtube.com", known), "other", "a name, not a host");
  assert.equal(siteVerdict("WhatsApp", "youtube.com", known), "other");
  assert.equal(siteVerdict("YouTube", "youtube.com", known), "same");
  assert.equal(siteVerdict("YouTube Music", "youtube.com", known), "same", "the same site (a subdomain)");
  assert.equal(siteVerdict("whatsapp.com", "youtube.com", known), "other");
  assert.equal(siteVerdict("Signal", "youtube.com", known), "unknown", "a name the app does not know: ask");
  assert.equal(siteVerdict(undefined, "youtube.com", known), "none");
  assert.equal(siteVerdict("", "youtube.com", known), "none");
});

test("CORE3 A3c: the remembered [for this task] only turns unknown into same_task; a clear other action stays an order or a question", async () => {
  const { sameTaskRemembered } = await import("./route-skill-check");
  assert.equal(sameTaskRemembered("unknown", "play", "other", true), "same_task");
  assert.equal(sameTaskRemembered("unknown", "play", null, true), "same_task");
  assert.equal(sameTaskRemembered("order", "play", "send_email", true), "order", "an order is never changed");
  assert.equal(sameTaskRemembered("unknown", null, "send_email", true), "unknown", "no stored action and a clear action: still asked");
  assert.equal(sameTaskRemembered("unknown", null, "other", true), "same_task");
  assert.equal(sameTaskRemembered("unknown", "play", "other", false), "unknown", "not remembered: asked");
});

// ── EXT (lane X): fit, extra, repeat_count are checked by shape ───────────────────────────────────────────────────────
const BASE = { skill_id: "s1", site: "web.whatsapp.com", order_action: "send_message", skill_action: "send_message" } as const;

test("EXT: a missing, bad or unknown fit counts as same", () => {
  assert.equal(checkRoutePick({ ...BASE }, [WA]).fit, "same", "no fit (an old answer)");
  for (const fit of ["EXTENDS", "more", 3, null, {}, ""]) assert.equal(checkRoutePick({ ...BASE, fit }, [WA]).fit, "same", `fit ${JSON.stringify(fit)}`);
  assert.equal(checkRoutePick({ ...BASE, fit: "extends" }, [WA]).fit, "extends");
});

test("EXT: unrelated drops the pick (the order learns); no pick is unrelated too", () => {
  const r = checkRoutePick({ ...BASE, fit: "unrelated" }, [WA]);
  assert.equal(r.skill, null);
  assert.equal(checkRoutePick({ ...BASE, skill_id: "s9", fit: "extends" }, [WA]).skill, null, "an id not in the list: no skill, so no extend");
});

test("EXT: repeat_count is a whole number 1..REPEAT_MAX, else dropped", () => {
  const ok = (n: unknown) => checkFit({ fit: "extends", extra: ["repeat"], repeat_count: n }).repeatCount;
  assert.equal(ok(10), 10);
  assert.equal(ok(1), 1);
  assert.equal(ok(20), 20);
  for (const n of [0, -3, 21, 25, 2.5, "10", null, NaN, Infinity]) assert.equal(ok(n), undefined, `${String(n)} is dropped`);
  assert.equal(checkRoutePick({ ...BASE, fit: "extends", extra: ["repeat"], repeat_count: 10 }, [WA]).repeatCount, 10);
  assert.equal("repeatCount" in checkRoutePick({ ...BASE, fit: "extends", extra: ["repeat"], repeat_count: 25 }, [WA]), false);
});

test("EXT: extra keeps only the enum kinds, once each; a valid count adds repeat", () => {
  assert.deepEqual(checkFit({ extra: ["add_step", "nonsense", "add_step", 4, "other"] }).extra, ["add_step", "other"]);
  assert.deepEqual(checkFit({ extra: "repeat" }).extra, [], "not a list");
  assert.deepEqual(checkFit({ extra: ["add_step"], repeat_count: 3 }).extra, ["repeat", "add_step"]);
  assert.equal(checkFit({ extra: ["repeat", "repeat", "add_step", "other", "repeat"] }).extra.length, 3);
});

test("EXT L-3: a valid repeat_count with fit same counts as extends (the order asks for N times); unrelated stays", () => {
  const r = checkRoutePick({ ...BASE, fit: "same", repeat_count: 5 }, [WA]);
  assert.equal(r.fit, "extends");
  assert.equal(r.repeatCount, 5);
  assert.equal(checkRoutePick({ ...BASE, repeat_count: 5 }, [WA]).fit, "extends", "no fit said, a count");
  assert.equal(checkRoutePick({ ...BASE, fit: "same", repeat_count: 99 }, [WA]).fit, "same", "a dropped count asks for nothing");
  assert.equal(checkRoutePick({ ...BASE, fit: "unrelated", repeat_count: 5 }, [WA]).skill, null);
});

test("D-ext8: extract and download are one file task (a pick, the same task); other pairs are not", () => {
  const BOOKS: RouteSkillEntry = { id: "s2", agentId: "a2", name: "copy the invoice table", agent: "Books", sites: ["books.test"], params: [], extract: true };
  const PDF: RouteSkillEntry = { id: "s3", agentId: "a2", name: "download the certificate", agent: "Books", sites: ["books.test"], params: [] };
  const base = { skill_id: "s2", site: "books.test", order_action: "download", skill_action: "extract" } as const;
  assert.equal(checkRoutePick(base, [BOOKS]).skill?.id, "s2", "an extract skill for an order read as download");
  assert.equal(checkRoutePick({ ...base, order_action: "extract", skill_action: "download" }, [BOOKS]).skill?.id, "s2");
  assert.equal(checkRoutePick({ ...base, order_action: "pay" }, [BOOKS]).skill, null, "another action is still no pick");
  assert.equal(checkRoutePick({ ...base, skill_id: "s3", order_action: "extract", skill_action: "download" }, [PDF]).skill, null,
    "a site-download skill (no extract step) is never picked for a table copy");
  assert.equal(checkRoutePick({ ...base, skill_id: "s3", order_action: "download", skill_action: "download" }, [PDF]).skill?.id, "s3");
  assert.equal(sameTaskOf("extract", "download"), "same_task", "\"make it csv\" read as download while an extract run is live");
  assert.equal(sameTaskOf("download", "extract"), "order", "a site-download run does not take a table copy as its own task");
  assert.equal(sameTaskOf("extract", "send_message"), "order");
});

test("owner 15 Dec: wordsNameOtherSite reads the user's words against the hosts the app knows", async () => {
  const { wordsNameOtherSite } = await import("./route-skill-check");
  const known = ["web.whatsapp.com", "youtube.com", "music.youtube.com", "gst.gov.in"];
  assert.equal(wordsNameOtherSite("search despacito on YouTube and play it", ["web.whatsapp.com"], known), "youtube.com");
  assert.equal(wordsNameOtherSite("open youtube.com", ["web.whatsapp.com"], known), "youtube.com", "a host as written");
  assert.equal(wordsNameOtherSite("search the name first", ["web.whatsapp.com"], known), null, "no site named");
  assert.equal(wordsNameOtherSite("send the youtube link on whatsapp", ["web.whatsapp.com"], known), null, "the run's own site is named too");
  assert.equal(wordsNameOtherSite("play the music video", ["youtube.com"], known), null, "music.youtube.com is the same site; 'music' is no site name");
  assert.equal(wordsNameOtherSite("the gst number is in the file", ["web.whatsapp.com"], known), null, "a name under 4 letters is not read");
  assert.equal(wordsNameOtherSite("youtube", [], known), null, "a run with no site: nothing to compare");
});

test("owner 15 Dec: sameTaskFor: a steer that names another known site is a new order, even with no site from the brain", async () => {
  const { sameTaskFor } = await import("./route-skill-check");
  const base = { here: "web.whatsapp.com", runHosts: ["web.whatsapp.com"], known: ["web.whatsapp.com", "youtube.com"], prev: "send_message" as const, ok: false };
  // The bug: the brain said steer, the same action, no site.
  assert.equal(sameTaskFor({ ...base, said: { action: "send_message", words: "search despacito on YouTube and play it" } }), "order");
  assert.equal(sameTaskFor({ ...base, said: { action: "send_message", words: "search the name first" } }), "same_task", "advice for the run");
  assert.equal(sameTaskFor({ ...base, said: { action: "send_message" } }), "same_task", "no words (an answer): the actions decide");
  assert.equal(sameTaskFor({ ...base, said: { action: "send_message", site: "whatsapp", words: "send it on whatsapp and youtube" } }), "same_task", "the brain named the run's site");
  assert.equal(sameTaskFor({ ...base, said: { site: "youtube.com" } }), "order", "the brain's site first");
  assert.equal(sameTaskFor({ ...base, said: { site: "Signal" } }), "unknown", "a site name the app cannot place is asked about");
  assert.equal(sameTaskFor({ ...base, ok: true, said: { action: "send_message", words: "play it on youtube" } }), "order", "[for this task] never turns another site into a steer");
  assert.equal(sameTaskFor({ ...base, said: { waiting: true, words: "use the second chat" } }), "same_task", "at an owner wait, words naming no site are the run's");
});
