/**
 * Q6 / D-vision bench rows for the extension's screenshot rules, run through the REAL orchestration (page/vision.ts
 * captureMasked) over a fake page (harness/shot.ts realShot). Quality mode is ON in each row (QUALITY_PROOF=off runs every
 * row with it OFF: each must then fail, which is its fails-without-fix proof for the switch). The mask classes themselves
 * (inputs, shadow DOM, iframes, canvases, ids) are unit-tested on a jsdom page in apps/extension/src/page/mask-vision.test.ts.
 */
import "../harness/env";
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { setLeanShots, setQualityFirst } from "@/lib/policy";
import { SIM } from "../../../../simulator/src/pages";
import { scenario, type ScenarioOptions } from "../harness/scenario";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";

function q(name: string, o: ScenarioOptions, fn: (w: World, t: TestContext) => Promise<void>): void {
  // main-green: the switches hold until the world closed (scenario.ts resets them), not only while the body runs.
  scenario(name, { ...o, before: () => {
    o.before?.();
    setQualityFirst(process.env.QUALITY_PROOF === "off" ? false : true);
    setLeanShots(false); // the mask pipeline rows: a screenshot before every explorer call (lean mode: lean-tab.bench.ts)
  } }, fn);
}
const imageCalls = (w: World) => w.model.log.filter((r) => r.images > 0);
const asked = (w: World) => w.ext.framesIn.filter((f) => "shot_ids" in f.raw).length;

q("vision-real-capture-reaches-the-model", {}, async (w) => {
  w.ext.shotMode = "real:ok";
  await w.human.say(WA);
  assert.ok(asked(w) > 0, "the server asked for a screenshot");
  assert.ok(w.ext.shotsSent.length > 0 && imageCalls(w).length > 0, "a verified masked screenshot reaches the page-reading call");
});

q("vision-focused-secret-no-screenshot", {}, async (w) => {
  w.ext.shotMode = "real:focused-secret";
  await w.human.say(WA);
  assert.ok(asked(w) > 0, "the server asked");
  assert.equal(w.ext.shotsSent.length, 0, "the extension sent no screenshot frame while a secret field had the focus");
  assert.equal(imageCalls(w).length, 0);
  assert.ok(w.model.byTool("explore_act").length > 0, "the run goes on with the table alone");
});

q("vision-view-changed-after-capture-sends-nothing", {}, async (w) => {
  w.ext.shotMode = "real:view-moved"; // scroll / zoom / resize between the mask and the check, every time
  await w.human.say(WA);
  assert.ok(asked(w) > 0);
  assert.equal(w.ext.shotsSent.length, 0);
  assert.equal(imageCalls(w).length, 0);
});

q("vision-view-changed-once-recaptures", {}, async (w) => {
  w.ext.shotMode = "real:view-moved-once";
  await w.human.say(WA);
  assert.ok(w.ext.shotsSent.length > 0 && imageCalls(w).length > 0, "second capture was stable: sent");
});

q("vision-boxes-moved-after-capture-sends-nothing", {}, async (w) => {
  w.ext.shotMode = "real:boxes-moved";
  await w.human.say(WA);
  assert.ok(asked(w) > 0);
  assert.equal(w.ext.shotsSent.length, 0);
  assert.equal(imageCalls(w).length, 0);
});

// H1: dynamic page text (the snapshot kept only its shape: a sent bubble, a chat row) is NOT static page text (R3). It must be
// named to the extension and named covered by it; a shot that skips it reaches no model.
q("vision-dynamic-text-is-asked-and-must-be-covered", {}, async (w) => {
  w.ext.shotMode = "ok";
  await w.human.say(WA);
  const withDyn = w.ext.shotsSent.filter((s) => s.dyn.length > 0);
  assert.ok(withDyn.length > 0, "the page had dynamic text (the sent bubble / a chat row)");
  for (const s of withDyn) {
    assert.ok(s.dyn.every((id) => s.asked.includes(id)), "every dynamic element is in shot_ids");
    assert.ok(s.dyn.every((id) => s.ids.includes(id)), "and the frame names each covered");
  }
  assert.ok(imageCalls(w).length > 0, "a fully covered shot reaches the page-reading call");
  const first = imageCalls(w).length;
  const from = w.model.log.length;
  w.ext.shotMode = "dyn-skipped"; // covers fields and echoes, skips the dynamic text
  await w.human.newChat();
  await w.human.say("message husn saying hello on whatsapp");
  // Looks whose page has dynamic text were refused; looks of a page without any (the chat list) may still carry a picture.
  const skippedWithDyn = w.ext.shotsSent.filter((s) => s.mode === "dyn-skipped" && s.dyn.length > 0).length;
  assert.ok(skippedWithDyn > 0, "the second chat had looks with dynamic text");
  const second = w.model.log.slice(from).filter((r) => r.images > 0).length;
  assert.ok(second < first, `a shot that skips dynamic text reaches no model (${second} image calls vs ${first} when covered)`);
  const cleanLooks = w.ext.shotsSent.filter((s) => s.mode === "dyn-skipped" && s.dyn.length === 0).length;
  assert.ok(second <= cleanLooks, `only looks with no dynamic text may carry a picture (${second} image calls, ${cleanLooks} such looks)`);
});

// R4 (NEW-3): a gate page (the lite login with its captcha) is never photographed for a model, even a fully masked shot.
q("vision-gate-page-no-screenshot-reaches-a-model", { world: { values: { "session.username": { value: SIM.username, label: "Username" }, "session.pan": { value: "ABCPE1234F", label: "PAN" } } } }, async (w) => {
  w.ext.shotMode = "ok"; // covers every field and echo: the only reason to refuse is the gate
  await w.human.say("register my business on the portal");
  const login = w.ext.shotsSent.filter((s) => s.mode === "ok").length;
  assert.equal(imageCalls(w).length, 0, "no model call carried an image on the captcha / login page");
  assert.equal(login, 0, "the extension was not even asked for a picture of a gate page");
});
