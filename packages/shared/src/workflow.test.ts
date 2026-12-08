/** #5 WORKFLOWS: the definition's name checks (by NAME only), incl. the loop item (L9) and jumps over a block (L11). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { zWorkflowDefinition } from "./workflow.ts";

const SKILL = "0190a000-0000-7000-8000-000000000001";
type Raw = Record<string, unknown>;
const skill = (id: string, inputs: Record<string, string> = {}, outputs: string[] = []): Raw => ({ kind: "skill", id, label: id, subagentId: SKILL, inputs, outputs });
const cond = (id: string, block: string, o: Raw): Raw => ({ kind: "condition", id, label: id, block, is: "failed", then: "next", else: "next", ...o });
const check = (blocks: Raw[], startValues: string[] = ["session.seed"]) => zWorkflowDefinition.safeParse({ blocks, startValues });
const messages = (r: ReturnType<typeof check>) => (r.success ? [] : r.error.issues.map((i) => i.message));

test("a loop's own item name can be mapped to the skill's parameter by the loop's inputs (L9)", () => {
  const loop = { kind: "loop", id: "b1", label: "Each", over: "file.list", subagentId: SKILL, itemAs: "session.item", inputs: { "session.contact": "session.item" } };
  assert.ok(check([loop], ["file.list"]).success, messages(check([loop], ["file.list"])).join());
  // `over` is read before the loop makes its item: it may not be the item name itself.
  const self = { ...loop, over: "session.item", inputs: {} };
  assert.match(messages(check([self], []))[0] ?? "", /not made by an earlier block/);
  // A later block still cannot read a name nobody made.
  assert.match(messages(check([skill("b1", { "session.x": "session.item" })], []))[0] ?? "", /not made by an earlier block/);
});

test("a jump over the block that makes a name: a block after the target may not read it (L11)", () => {
  const blocks = [
    skill("b1"),
    cond("b2", "b1", { then: { goto: "b4" } }),
    skill("b3", {}, ["session.made"]), // skipped when b2 jumps
    skill("b4", { "session.p": "session.made" }), // reads it after the target
  ];
  assert.match(messages(check(blocks)).join(), /may not be made/);
  // Made before the condition too: fine.
  const before = [skill("b0", {}, ["session.made"]), ...blocks];
  assert.ok(check(before).success, messages(check(before)).join());
  // Made again from the target on: fine.
  const again = [...blocks.slice(0, 3), skill("b4", {}, ["session.made"]), skill("b5", { "session.p": "session.made" })];
  assert.ok(check(again).success, messages(check(again)).join());
  // A start value is always there.
  const start = [skill("b1"), cond("b2", "b1", { then: { goto: "b4" } }), skill("b3", {}, ["session.seed"]), skill("b4", { "session.p": "session.seed" })];
  assert.ok(check(start).success);
  // Without a jump (next / end) the block runs, so the name is made.
  const noJump = [skill("b1"), cond("b2", "b1", { then: "end" }), skill("b3", {}, ["session.made"]), skill("b4", { "session.p": "session.made" })];
  assert.ok(check(noJump).success);
  // The else branch jumps too.
  const viaElse = [skill("b1"), cond("b2", "b1", { else: { goto: "b4" } }), skill("b3", {}, ["session.made"]), skill("b4", { "session.p": "session.made" })];
  assert.match(messages(check(viaElse)).join(), /may not be made/);
});
