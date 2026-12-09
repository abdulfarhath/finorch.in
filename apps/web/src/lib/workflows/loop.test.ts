/** D-integ-wf: the loop block's code-only column pick and its fail-closed checks (no database, no model). */
import "../../bench/harness/env";
import assert from "node:assert/strict";
import { test } from "node:test";
import { codeMap, itemColumn, itemParam, loopExecutor } from "./loop";
import type { WorkflowCtx, WorkflowScope } from "./types";

test("itemColumn: a one-column table's only column; else the ONE column named like the item or its parameter", () => {
  assert.equal(itemColumn(["Anything"], ["session.who"]), 0);
  assert.equal(itemColumn(["Name", "Contact"], ["session.item", "session.contact"]), 1);
  assert.equal(itemColumn(["Client name", "GSTIN"], ["session.client_name"]), 0, "spaces and case do not matter");
  assert.equal(itemColumn(["Name", "Phone"], ["session.contact"]), null, "no column named like it");
  assert.equal(itemColumn(["contact", "Contact"], ["session.contact"]), null, "two columns named like it: none is guessed");
  assert.equal(itemColumn(["Column 1", "Column 2"], ["session.contact"]), null, "a masked header never matches");
});

test("itemParam: exactly one value input takes the item", () => {
  assert.deepEqual(itemParam({ itemAs: "session.who", inputs: { "session.contact": "session.who", "session.message": "session.text" } }), { ok: true, param: "session.contact" });
  assert.equal(itemParam({ itemAs: "session.who", inputs: { "session.message": "session.text" } }).ok, false, "no input takes it");
  assert.equal(itemParam({ itemAs: "session.who", inputs: { "session.a": "session.who", "session.b": "session.who" } }).ok, false, "two inputs take it");
  assert.equal(itemParam({ itemAs: "file.row", inputs: { "file.doc": "file.row" } }).ok, false, "a file parameter cannot take a cell");
});

test("codeMap maps the item column to the parameter, or refuses with a plain note", async () => {
  const block = { itemAs: "session.who" } as never;
  const m = codeMap(block, "session.contact");
  assert.deepEqual(await m(null as never, { userId: "u" }, ["Name", "Contact"], []), { ok: true, map: [{ column: 1, name: "session.contact" }] });
  const r = await m(null as never, { userId: "u" }, ["Name", "Phone"], []);
  assert.equal(r.ok, false);
  assert.match((r as { why: string }).why, /session\.who/);
});

const ctx: WorkflowCtx = { userId: "u", workflowId: "w", workflowRunId: "r", sessionId: "s", chatId: null, free: true };
const scope: WorkflowScope = { get: async () => "v", put: async () => undefined, file: async () => null };
const loop = (o: Record<string, unknown> = {}) => ({
  kind: "loop", id: "bl", label: "Each", onFail: "stop", over: "file.list", subagentId: "00000000-0000-4000-8000-000000000000", itemAs: "session.who",
  inputs: { "session.contact": "session.who" }, outputs: [], ...o,
}) as never;

test("fail closed before anything runs: outputs, a session.x list, no item input, a missing file", async () => {
  const run = (b: never) => loopExecutor.run(null as never, ctx, b, scope);
  assert.match(JSON.stringify(await run(loop({ outputs: ["session.sum"] }))), /cannot hand values on/);
  assert.match(JSON.stringify(await run(loop({ over: "session.list" }))), /table file/);
  assert.match(JSON.stringify(await run(loop({ inputs: {} }))), /No input of this block takes session\.who/);
  const r = await run(loop());
  assert.deepEqual(r, { kind: "ended", outcome: "failed", note: "The file file.list is missing." });
});
