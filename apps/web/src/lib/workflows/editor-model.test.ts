import assert from "node:assert/strict";
import { test } from "node:test";
import { WORKFLOW_MAX_BLOCKS, WORKFLOW_BLOCK_KINDS, zBlockId, type WorkflowBlock } from "@orchesh/shared";
import {
  addBlock, blockTitle, conditionTargets, cronToWords, CRON_PRESETS, deleteBlock, draftOf, emptyDraft, freshBlockId, gotoTargets,
  insertName, isSessionName, moveBlock, namesAvailable, newBlock, parseNames, presetOf, sessionNames, updateBlock, validateDraft, type WorkflowDraft,
} from "./editor-model.ts";

const SK = "0f3a6a52-2f3b-4f0a-9a43-6f6a8d2b1c11";
const skill = (id: string, outputs: string[] = [], inputs: Record<string, string> = {}): WorkflowBlock =>
  ({ ...newBlock("skill", id), label: `S ${id}`, subagentId: SK, outputs, inputs }) as WorkflowBlock;

test("fresh ids match the block id rule and never repeat", () => {
  const used: string[] = [];
  for (let i = 0; i < 200; i++) {
    const id = freshBlockId(used);
    assert.ok(zBlockId.safeParse(id).success, id);
    assert.ok(!used.includes(id));
    used.push(id);
  }
  // a stuck random source still finds a free id
  assert.equal(freshBlockId(["b0000"], () => 0), "b0");
  assert.equal(freshBlockId(["b0000", "b0", "b1"], () => 0), "b2");
});

test("add puts a block of the kind at the end or at a place; a full list stays", () => {
  let b: WorkflowBlock[] = [];
  b = addBlock(b, "skill", "ba");
  b = addBlock(b, "wait", "bb");
  b = addBlock(b, "email", "bc", 1);
  assert.deepEqual(b.map((x) => `${x.id}:${x.kind}`), ["ba:skill", "bc:email", "bb:wait"]);
  let full: WorkflowBlock[] = [];
  for (let i = 0; i < WORKFLOW_MAX_BLOCKS; i++) full = addBlock(full, "wait", `bw${i}`);
  assert.equal(full.length, WORKFLOW_MAX_BLOCKS);
  assert.equal(addBlock(full, "wait", "bz").length, WORKFLOW_MAX_BLOCKS);
});

test("every kind has a starting block with its kind and id", () => {
  for (const k of WORKFLOW_BLOCK_KINDS) {
    const b = newBlock(k, "bx");
    assert.equal(b.kind, k);
    assert.equal(b.id, "bx");
  }
});

test("move swaps neighbours; at an end it stays; the input is not changed", () => {
  const a = [skill("ba"), skill("bb"), skill("bc")];
  assert.deepEqual(moveBlock(a, 1, -1).map((x) => x.id), ["bb", "ba", "bc"]);
  assert.deepEqual(moveBlock(a, 1, 1).map((x) => x.id), ["ba", "bc", "bb"]);
  assert.deepEqual(moveBlock(a, 0, -1).map((x) => x.id), ["ba", "bb", "bc"]);
  assert.deepEqual(moveBlock(a, 2, 1).map((x) => x.id), ["ba", "bb", "bc"]);
  assert.deepEqual(a.map((x) => x.id), ["ba", "bb", "bc"]);
});

test("delete removes the block and resets a condition that pointed at it", () => {
  const cond = { ...newBlock("condition", "bc"), block: "ba", is: "failed", then: { goto: "bd" }, else: { goto: "bd" } } as WorkflowBlock;
  const out = deleteBlock([skill("ba"), cond, skill("bd")], "bd");
  const c = out.find((x) => x.id === "bc");
  assert.ok(c && c.kind === "condition");
  assert.equal(c.then, "next");
  assert.equal(c.else, "next");
  assert.equal(c.block, "ba");
  const out2 = deleteBlock([skill("ba"), cond, skill("bd")], "ba");
  const c2 = out2.find((x) => x.id === "bc");
  assert.ok(c2 && c2.kind === "condition" && c2.block === "");
});

test("update changes fields but never the kind or the id", () => {
  const out = updateBlock([skill("ba")], "ba", { label: "New", kind: "wait", id: "bz" });
  assert.equal(out[0]!.label, "New");
  assert.equal(out[0]!.kind, "skill");
  assert.equal(out[0]!.id, "ba");
});

test("names offered to block i are the start values and what EARLIER blocks make, nothing after", () => {
  const blocks: WorkflowBlock[] = [
    skill("ba", ["file.gstr2b", "session.total"]),
    { ...newBlock("extract", "bb"), from: "file.gstr2b", as: "file.table" } as WorkflowBlock,
    { ...newBlock("loop", "bl"), over: "file.table", subagentId: SK, itemAs: "session.row", outputs: ["session.sum"] } as WorkflowBlock,
    skill("bd", ["session.late"]),
  ];
  assert.deepEqual(namesAvailable(["session.gstin"], blocks, 0), ["session.gstin"]);
  assert.deepEqual(namesAvailable(["session.gstin"], blocks, 1), ["session.gstin", "file.gstr2b", "session.total"]);
  assert.deepEqual(namesAvailable([], blocks, 3), ["file.gstr2b", "session.total", "file.table", "session.row", "session.sum"]);
  assert.ok(!namesAvailable([], blocks, 3).includes("session.late"));
  // empty and duplicate names are not offered
  assert.deepEqual(namesAvailable(["session.a", "session.a", ""], [], 0), ["session.a"]);
});

test("a condition may test earlier blocks and jump to later ones only", () => {
  const b = [skill("ba"), skill("bb"), skill("bc"), skill("bd")];
  assert.deepEqual(conditionTargets(b, 2).map((x) => x.id), ["ba", "bb"]);
  assert.deepEqual(gotoTargets(b, 1).map((x) => x.id), ["bc", "bd"]);
  assert.deepEqual(gotoTargets(b, 3), []);
});

test("insert name puts {name} at the cursor and ignores a bad name", () => {
  assert.deepEqual(insertName("Hello ", "session.client"), { text: "Hello {session.client}", cursor: 22 });
  assert.deepEqual(insertName("ab", "session.x", 1), { text: "a{session.x}b", cursor: 12 });
  assert.deepEqual(insertName("ab", "Mr Smith"), { text: "ab", cursor: 2 });
  assert.deepEqual(insertName("ab", "Mr Smith", 0), { text: "ab", cursor: 0 });
});

test("parse names keeps valid unique names from lines or commas", () => {
  assert.deepEqual(parseNames("session.a\nfile.b, Session.A\nnope\n  session.c-d "), ["session.a", "file.b"]);
});

test("cron in words: the common shapes", () => {
  assert.equal(cronToWords("0 9 1 * *"), "Every month on day 1 at 09:00 IST");
  assert.equal(cronToWords("30 18 * * *"), "Every day at 18:30 IST");
  assert.equal(cronToWords("0 9 * * 1-5"), "Every weekday at 09:00 IST");
  assert.equal(cronToWords("0 9 * * 1"), "Every Monday at 09:00 IST");
  assert.equal(cronToWords("0 9 * * 0"), "Every Sunday at 09:00 IST");
  assert.equal(cronToWords("0 9 * * 7"), "Every Sunday at 09:00 IST");
  assert.equal(cronToWords("*/15 * * * *"), "Every 15 minutes");
  assert.equal(cronToWords("0 * * * *"), "Every hour, on the hour");
  assert.equal(cronToWords("5 * * * *"), "Every hour at minute 5");
  assert.equal(cronToWords(null), "");
  assert.equal(cronToWords("  "), "");
});

test("cron in words: what it does not understand says custom, never a wrong sentence", () => {
  for (const c of ["0 9 1 6 *", "0 9 1,15 * *", "0 25 * * *", "61 9 * * *", "0 9 * *", "0 9 32 * *", "0 9 1 * 1"]) {
    assert.match(cronToWords(c), /^Custom schedule/, c);
  }
});

test("the presets read back as their own words and map back to their id", () => {
  for (const p of CRON_PRESETS) {
    assert.equal(presetOf(p.cron), p.id);
  }
  assert.equal(presetOf("5 5 5 5 5"), "custom");
  assert.equal(presetOf(""), "none");
  assert.equal(cronToWords("0 9 1 * *"), "Every month on day 1 at 09:00 IST");
});

const good = (): WorkflowDraft => ({
  name: "Monthly GST", schedule: "0 9 1 * *", startValues: ["session.gstin"],
  blocks: [skill("ba", ["file.gstr2b"], { "session.gstin": "session.gstin" }), { ...newBlock("wait", "bb"), label: "Pause", minutes: 2 } as WorkflowBlock],
});

test("a good draft validates to the save the server takes", () => {
  const r = validateDraft(good());
  assert.ok(r.ok);
  assert.equal(r.save.name, "Monthly GST");
  assert.equal(r.save.schedule, "0 9 1 * *");
  assert.equal(r.save.definition.blocks.length, 2);
});

test("an empty draft and a new block with blanks say what to fix, by block", () => {
  const r0 = validateDraft(emptyDraft());
  assert.ok(!r0.ok);
  assert.ok(r0.errors.general.length >= 1);
  const d = good();
  d.blocks = addBlock(d.blocks, "skill", "bn");
  const r = validateDraft(d);
  assert.ok(!r.ok);
  assert.ok((r.errors.byBlock["bn"] ?? []).length >= 1, JSON.stringify(r.errors));
  assert.equal(r.errors.byBlock["ba"], undefined);
  assert.ok(r.errors.count >= 1);
});

test("reading a name an earlier block does not make is an error on THAT block, in plain words", () => {
  const d = good();
  d.blocks = [skill("ba", [], { "session.pan": "session.nobody" })];
  const r = validateDraft(d);
  assert.ok(!r.ok);
  const lines = r.errors.byBlock["ba"] ?? [];
  assert.ok(lines.some((l) => /session\.nobody is not made by a step above or a start value/.test(l)), JSON.stringify(lines));
});

test("moving a block above the one that makes its name is caught", () => {
  const d = good();
  d.blocks = [skill("bb", [], { "session.x": "file.gstr2b" }), skill("ba", ["file.gstr2b"])];
  const r = validateDraft(d);
  assert.ok(!r.ok);
  assert.ok((r.errors.byBlock["bb"] ?? []).length >= 1);
});

test("a bad schedule line and a blank name are general errors", () => {
  const d = good();
  d.name = " ";
  d.schedule = "every day";
  const r = validateDraft(d);
  assert.ok(!r.ok);
  assert.ok(r.errors.general.includes("Give the workflow a name"));
  assert.ok(r.errors.general.includes("The schedule line is not valid"));
});

test("a blank schedule is no schedule; draftOf copies the definition", () => {
  const d = good();
  d.schedule = "  ";
  const r = validateDraft(d);
  assert.ok(r.ok && r.save.schedule === null);
  const ok = validateDraft(good());
  assert.ok(ok.ok);
  const copy = draftOf("A", null, ok.save.definition);
  copy.blocks[0]!.label = "changed";
  assert.notEqual(ok.save.definition.blocks[0]!.label, "changed");
});

test("block title falls back to the kind word", () => {
  assert.equal(blockTitle(newBlock("email", "bx")), "Email");
  assert.equal(blockTitle(skill("ba")), "S ba");
});

test("LOW-1: pickers offer session names only where a file cannot go; a file name is not taken as a start value", () => {
  const names = namesAvailable(["session.gstin"], [skill("b1", ["file.report", "session.total"])], 1);
  assert.deepEqual(names, ["session.gstin", "file.report", "session.total"]);
  assert.deepEqual(sessionNames(names), ["session.gstin", "session.total"]);
  assert.ok(isSessionName("session.gstin"));
  assert.ok(!isSessionName("file.report"));
  assert.ok(!isSessionName("session.Bad"));
  // a {file.x} is never put into a mail text
  assert.deepEqual(insertName("Hi ", "file.report"), { text: "Hi ", cursor: 3 });
  assert.equal(insertName("Hi ", "session.total").text, "Hi {session.total}");
  // a draft with a file start value is refused with the same check the server makes
  const d: WorkflowDraft = { ...emptyDraft(), name: "W", startValues: ["file.report"], blocks: [skill("b1")] };
  const r = validateDraft(d);
  assert.equal(r.ok, false);
});
