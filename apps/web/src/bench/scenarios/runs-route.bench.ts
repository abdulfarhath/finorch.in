/**
 * D-rev21 (SPEC-5 A7, RN-1): the known-skill router is the model's pick, checked by code (real id, the order's site is
 * the skill's site, the same action). Orders that only share words with the saved WhatsApp skill never replay it, and a
 * word in a message body is never the order's site. Own file: a fresh world.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { POST as createRunRoute } from "@/app/api/runs/route";
import { savedSubagent, lastRun, waOrder } from "../harness/flows";
import { scenario } from "../harness/scenario";
import { HOSTS } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";

for (const order of ["send money to ravi", "write an email to ravi", "send hi to ravi on signal"]) {
  scenario(`runs:not-the-known-skill:${order}`, {}, async (w) => {
    await waOrder(w, WA, { save: "message a contact" });
    const saved = (await lastRun(w))!;
    await w.human.newChat();
    await w.human.say(order);
    const runs = (await w.allRuns()).filter((r) => r.id !== saved.id && r.mode === "replay");
    assert.deepEqual(runs.map((r) => r.goal), [], `"${order}" never replays the WhatsApp skill`);
    const offered = (await w.human.cards()).filter((c) => c.data.known);
    assert.deepEqual(offered.map((c) => c.data.markdown), [], `"${order}" is not offered the WhatsApp skill`);
  });
}

scenario("runs:body-word-is-not-a-site", { world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  // "check amazon" is the message, not the site: the chat's own skill replays on WhatsApp, no new site, no tab elsewhere.
  await waOrder(w, WA, { save: "message a contact" });
  const onWa = () => w.browser.liveTabs().every((t) => new URL(t.url).host === HOSTS.wa);
  await w.human.say("message husn saying check amazon and youtube");
  const run = (await lastRun(w))!;
  assert.equal(run.mode, "replay", "the chat's skill replays: the words in the message are not a site");
  assert.ok(onWa(), "no tab on another site for a word in the message");
});

scenario("runs:api-runs-chat-not-mine-is-not-found", {}, async (w) => {
  // D-rev21: POST /api/runs with a chat id the user cannot see (another user's chat: RLS hides it) is 404, no run.
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  const runs = (await w.allRuns()).length;
  const res = await w.as(() => createRunRoute(new Request("http://app.bench.test/api/runs", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ subagentId: sub.id, chatId: crypto.randomUUID() }),
  })));
  assert.equal(res.status, 404, await res.clone().text());
  assert.equal((await w.allRuns()).length, runs, "no run was made");
});
