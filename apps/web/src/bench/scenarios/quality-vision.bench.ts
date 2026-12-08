/**
 * Q6 / D-vision bench rows for the extension's screenshot rules, run through the REAL orchestration (page/vision.ts
 * captureMasked) over a fake page (harness/shot.ts realShot). Quality mode is ON in each row (QUALITY_PROOF=off runs every
 * row with it OFF: each must then fail, which is its fails-without-fix proof for the switch). The mask classes themselves
 * (inputs, shadow DOM, iframes, canvases, ids) are unit-tested on a jsdom page in apps/extension/src/page/mask-vision.test.ts.
 */
import "../harness/env";
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { setQualityFirst } from "@/lib/policy";
import { scenario, type ScenarioOptions } from "../harness/scenario";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";

function q(name: string, o: ScenarioOptions, fn: (w: World, t: TestContext) => Promise<void>): void {
  scenario(name, o, async (w, t) => {
    setQualityFirst(process.env.QUALITY_PROOF === "off" ? false : true);
    try { await fn(w, t); } finally { setQualityFirst(null); }
  });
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
