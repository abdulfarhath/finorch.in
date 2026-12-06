/**
 * U5/U6 (D-166): the Agents chart. Pure parts only: agents + learned skills + the ready-made catalog -> tree nodes
 * (catalog tasks are grey "not learned yet" skills under their agent), and the WAI-ARIA tree keyboard rules.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PAGES_TERMS } from "@orchesh/shared";
import { buildAgentTree, catalogAgents, treeChanged, treeKey, visibleIds, type TreeAgent } from "./agent-tree";

const agents = [
  { id: "a1", name: "YouTube", slug: "youtube", palette: "gst" as const, state: "idle" as const },
  { id: "a2", name: "GST returns", slug: "gst-returns", palette: "hr" as const, state: "working" as const },
];
const skills = [
  { id: "s1", agentId: "a1", name: "Song player" },
  { id: "s2", agentId: "a2", name: "GSTR-1" },
  { id: "s3", agentId: "a2", name: "Notice reply" },
];
const catalog = [
  { agent: "GST", name: "GST registration", order: "Register [client name] for GST" },
  { agent: "GST", name: "gstr-1", order: "Prepare GSTR-1" },
  { agent: "MCA", name: "LLP registration", order: "Register the LLP [LLP name]" },
];

test("tree: real agents first with their learned skills, catalog tasks grey under the matching agent", () => {
  const tree = buildAgentTree({ agents, skills, catalog });
  assert.deepEqual(tree.map((a) => [a.id, a.name, a.learned]), [
    ["a:a1", "YouTube", true],
    ["a:a2", "GST returns", true],
    ["c:mca", "MCA", false],
  ]);
  const [yt, gst, mca] = tree as [TreeAgent, TreeAgent, TreeAgent];
  assert.deepEqual(yt.skills, [{ id: "s:s1", name: "Song player", learned: true, href: "/skills/s1" }]);
  // a learned skill with the same name hides its grey copy ("gstr-1" = "GSTR-1"); learned first, then grey
  assert.deepEqual(gst.skills.map((s) => [s.name, s.learned]), [["GSTR-1", true], ["Notice reply", true], ["GST registration", false]]);
  assert.equal(gst.state, "working");
  assert.deepEqual(mca.skills, [{ id: "c:mca:0", name: "LLP registration", learned: false, order: "Register the LLP [LLP name]" }]);
  assert.equal(mca.state, "idle");
});

test("tree: no agents yet shows only the catalog agents", () => {
  const tree = buildAgentTree({ agents: [], skills: [], catalog });
  assert.deepEqual(tree.map((a) => a.id), ["c:gst", "c:mca"]);
  assert.ok(tree.every((a) => a.skills.every((s) => !s.learned)));
});

test("tree: an agent's own skills never go under another agent (ids are per agent)", () => {
  const tree = buildAgentTree({ agents, skills: [...skills, { id: "s9", agentId: "zz", name: "Orphan" }], catalog: [] });
  assert.equal(tree.flatMap((a) => a.skills).length, 3);
});

test("library tasks map to agents: every ready-made task has an agent; GST has registration, LUT, GSTR-1, GSTR-9, GSTR-9C", () => {
  const groups = catalogAgents(PAGES_TERMS.library);
  for (const t of PAGES_TERMS.library) assert.ok(t.agent.length > 0 && t.order.length > 0, t.name);
  const gst = groups.find((g) => g.name === "GST");
  assert.ok(gst);
  for (const want of ["GST registration", "LUT filing", "GSTR-1", "GSTR-9", "GSTR-9C"]) {
    assert.ok(gst.tasks.some((t) => t.name === want), want);
  }
  assert.equal(groups.reduce((n, g) => n + g.tasks.length, 0), PAGES_TERMS.library.length);
});

const tree = buildAgentTree({ agents, skills, catalog });

test("keys: visible ids follow the open agents", () => {
  assert.deepEqual(visibleIds(tree, new Set()), ["a:a1", "a:a2", "c:mca"]);
  assert.deepEqual(visibleIds(tree, new Set(["a:a2"])), ["a:a1", "a:a2", "s:s2", "s:s3", "c:gst:0", "c:mca"]);
});

test("keys: arrows move, right opens then goes in, left closes then goes out", () => {
  const closed = new Set<string>();
  assert.deepEqual(treeKey(tree, { focus: "a:a1", open: closed }, "ArrowDown"), { focus: "a:a2", open: closed });
  assert.deepEqual(treeKey(tree, { focus: "a:a1", open: closed }, "ArrowUp"), { focus: "a:a1", open: closed });
  assert.deepEqual(treeKey(tree, { focus: "a:a2", open: closed }, "End"), { focus: "c:mca", open: closed });
  assert.deepEqual(treeKey(tree, { focus: "c:mca", open: closed }, "Home"), { focus: "a:a1", open: closed });

  const opened = treeKey(tree, { focus: "a:a2", open: closed }, "ArrowRight");
  assert.deepEqual(opened, { focus: "a:a2", open: new Set(["a:a2"]) });
  assert.deepEqual(treeKey(tree, opened, "ArrowRight"), { focus: "s:s2", open: opened.open });
  assert.deepEqual(treeKey(tree, { focus: "s:s3", open: opened.open }, "ArrowLeft"), { focus: "a:a2", open: opened.open });
  assert.deepEqual(treeKey(tree, opened, "ArrowLeft"), { focus: "a:a2", open: new Set() });
  // a skill has no children: right does nothing
  assert.deepEqual(treeKey(tree, { focus: "s:s2", open: opened.open }, "ArrowRight"), { focus: "s:s2", open: opened.open });
});

test("keys: Enter and Space open/close an agent and activate a skill; * opens every agent", () => {
  const closed = new Set<string>();
  assert.deepEqual(treeKey(tree, { focus: "a:a1", open: closed }, "Enter"), { focus: "a:a1", open: new Set(["a:a1"]) });
  assert.deepEqual(treeKey(tree, { focus: "a:a1", open: new Set(["a:a1"]) }, " "), { focus: "a:a1", open: new Set() });
  const open = new Set(["a:a1"]);
  assert.deepEqual(treeKey(tree, { focus: "s:s1", open }, "Enter"), { focus: "s:s1", open, activate: "s:s1" });
  assert.deepEqual(treeKey(tree, { focus: "a:a1", open: closed }, "*"), { focus: "a:a1", open: new Set(["a:a1", "a:a2", "c:mca"]) });
  // an unknown key changes nothing and is not handled
  assert.equal(treeKey(tree, { focus: "a:a1", open: closed }, "x"), null);
});

// D-rev16: the tree moves DOM focus only after a key that really changed focus or the open agents. A key that changes
// nothing must not leave the "moved by key" flag set (a later mouse toggle would then steal focus).
test("keys: treeChanged is false for a key that changes nothing", () => {
  const closed = new Set<string>();
  const open = new Set(["a:a2"]);
  const at = (focus: string, o: ReadonlySet<string>) => ({ focus, open: o });
  const no = (focus: string, o: ReadonlySet<string>, key: string) => treeChanged(at(focus, o), treeKey(tree, at(focus, o), key)!);
  assert.equal(no("a:a1", closed, "ArrowUp"), false, "Up on the first row");
  assert.equal(no("c:mca", closed, "End"), false, "End on the last row");
  assert.equal(no("s:s2", open, "ArrowRight"), false, "Right on a skill");
  assert.equal(no("c:gst:0", open, "Enter"), false, "Enter on a grey skill only activates");
  assert.equal(no("a:a1", new Set(["a:a1", "a:a2", "c:mca"]), "*"), false, "* with every agent open");
  assert.equal(no("a:a1", closed, "ArrowDown"), true);
  assert.equal(no("a:a1", closed, "Enter"), true);
});
