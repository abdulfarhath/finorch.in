/**
 * Live run 4 (wiki-edit, "type FINORCH test 4821 in the Wikipedia sandbox editor, don't save"). The live run's IP was
 * blocked by Wikipedia, which then shows "View source" with a READ-ONLY box: the executor refused every TYPE ("no
 * match") and the explorer kept trying, then said only "I could not type". A wiki-like copy (books.test/sandbox,
 * simulator/src/practice.ts) checks both pages. Rows:
 *   sandbox:types-and-never-saves   an editable box: the text is typed, the run ends done, nothing is published.
 *   sandbox:read-only-says-why      the "View source" box shows as disabled: no TYPE is sent, the run stops and says the
 *                                   site's own reason in plain words (live run 5: "This IP address range has been globally
 *                                   blocked" was told as "the edit box is locked"); no "do it yourself" hand-off, the page
 *                                   is untouched, and the chat's stop fact names the block (never "I do not know why").
 */
import "../harness/env";
import assert from "node:assert/strict";
import { SANDBOX_HEAD } from "../../../../simulator/src/practice";
import { intentReply } from "../harness/brain-policy";
import { lastRun } from "../harness/flows";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const TEXT = "FINORCH test 4821";
const box = (w: World) => (w.ext.tab!.document.getElementById("wpTextbox1") as HTMLTextAreaElement | null)?.value;

scenario("sandbox:types-and-never-saves", {}, async (w) => {
  await w.human.say(`on https://books.test/sandbox/edit type ${TEXT} in the sandbox editor but dont save`);
  const run = (await lastRun(w))!;
  assert.equal(run.status, "done", `the run ends done (status ${run.status})`);
  assert.equal(box(w), TEXT, "the editor holds the text");
  assert.ok(w.ext.tab!.url.endsWith("/sandbox/edit"), `the tab stays on the edit page (url ${w.ext.tab!.url})`);
  assert.deepEqual(w.ext.acts.filter((a) => a.op === "CLICK"), [], "nothing was pressed: Publish changes is the user's");
  assert.ok(w.model.log.every((r) => !r.text.includes(SANDBOX_HEAD)), "the box's text never reaches a model");
});

scenario("sandbox:read-only-says-why", {}, async (w) => {
  await w.human.say(`on https://books.test/sandbox/view-source type ${TEXT} in the sandbox editor but dont save`);
  const run = (await lastRun(w))!;
  assert.notEqual(run.status, "done", "a read-only page is never reported as done");
  assert.deepEqual(w.ext.acts.filter((a) => a.op === "TYPE" || a.op === "CLICK"), [], "no TYPE into a read-only box, nothing pressed");
  const table = w.model.byTool("explore_act").map((r) => r.text).join("\n");
  assert.match(table, /textbox "Wikitext source editor" state=disabled/, "the explorer sees the box as disabled");
  assert.equal(box(w), SANDBOX_HEAD, "the page is untouched");
  const said = JSON.stringify(await w.human.cards());
  assert.match(said, /books\.test does not let this browser edit here: the page says this network address is blocked from editing/, "the site's reason in plain words");
  assert.doesNotMatch(said, /Do this one step yourself/, "no hand-off of a step the site refuses");
  assert.equal(run.status, "paused", `the run stops (status ${run.status})`);
  w.model.use({ brain_reply: (req) => intentReply(req, { intent: "question" }, { reply: "The site blocks editing here." }) });
  await w.human.say("why did it stop?");
  const asked = w.model.byTool("brain_reply").at(-1);
  assert.ok(asked, "the brain was asked");
  assert.match(asked.text, /Why it stopped: the site does not let this browser edit/, "the chat's words get the real reason, never 'not known'");
});
