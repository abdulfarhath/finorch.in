/**
 * Live run 4 (ti-drag, "drag A onto B" on the-internet's /drag_and_drop): the explorer has a DRAG act. The page (a copy
 * at books.test/drag_and_drop, simulator/src/practice.ts) moves only on real HTML5 drag events with the drag's
 * DataTransfer; the fake extension drops the item the way the content script does (harness/exec.ts `drag`). Rows:
 *   drag:learn-a-onto-b     the run drags the first draggable item onto the second and ends done; the columns swap;
 *                           the saved step is a DRAG with its drop place (`to`, by the items' own ids, never their text).
 *   drag:replay-no-ai       the saved skill (format 4: the items by their `#id`) drags again in a new tab with no model call.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { skillVersions } from "../harness/extract-helpers";
import { lastRun, runSkill, savedSubagent } from "../harness/flows";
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
