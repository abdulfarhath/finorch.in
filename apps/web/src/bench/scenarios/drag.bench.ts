/**
 * Live run 4 (ti-drag, "drag A onto B" on the-internet's /drag_and_drop): the explorer has a DRAG act. The page (a copy
 * at books.test/drag_and_drop, simulator/src/practice.ts) moves only on real HTML5 drag events with the drag's
 * DataTransfer; the fake extension drops the item the way the content script does (harness/exec.ts `drag`). Rows:
 *   drag:learn-a-onto-b     the run drags the first draggable item onto the second and ends done; the columns swap;
 *                           the saved step is a DRAG with its drop place (`to`, by the items' own ids, never their text).
 *   drag:replay-no-ai       the saved skill (format 4: the items by their `#id`) drags again in a new tab with no model call.
 * Live run 5 (ti-drag-l3): the drop worked live (the tab showed B | A from the drag on), but the next table said "nothing on the
 * page changed" (the items' text is value-blind) and the model pressed the items to "confirm boxes swapped" until the user was
 * asked. The script now does what that model did when told so; learn-a-onto-b passes only because the explorer is told the
 * drop worked (DROP_WORKED_NOTE) and gets no false "nothing changed" line.
 * Live run 6 (ti-drag-l1/l2/l3): the swap worked live again, then the plan's "check that the boxes swapped" item became "read
 * first box label" 3 times and the user was asked. The script reads once; the run ends done only because the drop fact stays
 * until a new step is saved (fails without it: waiting_human).
 * Live run 7 (ti-drag-l2, main 9ba4593): the swap worked live once more (tab: column A "B") and the explorer answered DONE, but
 * the FINAL check refused it 3 times ("the box labels are hidden, so the page can't show whether they swapped").
 *   drag:final-check-told-the-drop   quality on, one call per step: the scripted final check answers like the live one
 *                           (unsure, labels hidden) unless code tells it the drop fact; the run ends done (fails without it).
 */
import "../harness/env";
import assert from "node:assert/strict";
import { skillVersions } from "../harness/extract-helpers";
import { lastRun, runSkill, savedSubagent } from "../harness/flows";
import { tagOf } from "../harness/model";
import { setQualityFirst, setStepCalls } from "@/lib/policy";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const ORDER = "on https://books.test/drag_and_drop drag A onto B";
const columns = (w: World) => ["column-a", "column-b"].map((id) => w.ext.tab!.document.getElementById(id)?.textContent?.trim());
const runCalls = (w: World, from: number) => w.model.log.slice(from).filter((r) => ["explore_act", "act", "recipe_tidy"].includes(r.tool));

async function learn(w: World) {
  await w.human.say(ORDER);
  const run = (await lastRun(w))!;
  assert.equal(run.status, "done", `the run ends done (status ${run.status})`);
  return run;
}

scenario("drag:learn-a-onto-b", {}, async (w) => {
  await learn(w);
  assert.deepEqual(columns(w), ["B", "A"], "A was dropped onto B: the columns swapped");
  const drags = w.ext.acts.filter((a) => a.op === "DRAG");
  assert.equal(drags.length, 1, "one drag");
  assert.equal(drags[0]!.reply, "ok");
  assert.deepEqual(w.ext.acts.filter((a) => a.op === "CLICK"), [], "no press on the items to confirm the drop");
  // Live run 6: the drop fact stays after a failed "read first box label" (not only on the first call after the drop).
  const told = w.model.byTool("explore_act").filter((r) => /Your DRAG worked/.test(r.text));
  assert.ok(told.length >= 2, `the explorer is still told the drop worked after its check failed (${told.length} calls)`);
  const after = w.model.byTool("explore_act").at(-1)!.text;
  assert.match(after, /Your DRAG worked: the browser saw the page change at the drop/, "the explorer is told the drop worked");
  assert.doesNotMatch(tagOf(after, "page"), /nothing on the page changed/, "no false 'nothing changed' after a drop");
  // The explorer saw the items as value-blind draggable rows, never their text.
  const table = w.model.byTool("explore_act").map((r) => r.text).join("\n");
  assert.match(table, /<para len=1 digits=no> draggable/);
  assert.doesNotMatch(table, /column-a|column-b/, "the items' ids stay with code");
  await w.human.save("drag a onto b");
  const sub = await savedSubagent(w);
  const steps = (await skillVersions(w, sub.id)).at(-1)!.steps as unknown as { op?: string; target?: { label: string[] }; to?: { role: string; label: string[] } }[];
  const step = steps.find((s) => s.op === "DRAG");
  assert.ok(step, `a DRAG step is saved (ops ${steps.map((s) => s.op).join(",")})`);
  assert.equal(step.target?.label[0], "#column-a", "the item by its own id");
  assert.deepEqual(step.to, { role: "text", label: ["#column-b"] }, "the drop place by its own id");
});

scenario("drag:replay-no-ai", {}, async (w) => {
  await learn(w);
  await w.human.save("drag a onto b");
  const sub = await savedSubagent(w);
  const before = w.model.log.length;
  const replay = (await runSkill(w, sub.id, ORDER))!;
  assert.equal(replay.status, "done", `the replay ends done (status ${replay.status})`);
  assert.deepEqual(runCalls(w, before).map((r) => r.tool), [], "the replay made no explorer or resolver request");
  assert.deepEqual(columns(w), ["B", "A"], "the replay dropped A onto B again");
});

scenario("drag:final-check-told-the-drop", { before: () => { setQualityFirst(true); setStepCalls("one"); } }, async (w) => {
  // The live check's own answer when it only sees the value-blind items (run 7's server log), unless the code fact is in its question.
  w.model.use({ effect_check: (req) => (/whole task/.test(req.text) && !/Code fact: the last step was a DRAG/.test(req.text)
    ? { happened: "unsure", reason: "Both box labels are hidden, so the page can't show whether the boxes swapped places." }
    : { happened: "yes", reason: "the drop changed the items" }) });
  await learn(w);
  assert.deepEqual(columns(w), ["B", "A"], "A was dropped onto B");
  const finals = w.model.byTool("effect_check").filter((r) => /whole task/.test(r.text));
  assert.equal(finals.length, 1, "one final check, passed at once");
  assert.match(finals[0]!.text, /Code fact: the last step was a DRAG/);
  assert.doesNotMatch(finals[0]!.text, /column-a|column-b/, "the items' ids stay with code");
});
