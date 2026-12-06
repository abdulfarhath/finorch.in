// loop 10.3 (SPEC-2 §2): the app's routing prompt is `orchestrator.md` and its words for the user are the new ones.
// Card kinds and tool names in backticks are internal names and may keep the old words (`teach`, `agent_suggest`).
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadPrompt } from "./prompts.ts";

const BANNED = ["commander", "officer", "officers", "soldier", "soldiers", "skill", "skills", "session", "sessions",
  "gate", "gates", "sign", "signed", "draft", "drafts", "version", "versions", "mission", "missions", "training"];

const tool = { name: "show_card", description: "x", input_schema: { type: "object" as const } };

test("the app's routing prompt loads as `orchestrator` with the code-built tool", () => {
  const p = loadPrompt("orchestrator", tool);
  assert.equal(p.id, "orchestrator");
  assert.equal(p.tool.name, "show_card");
});

test("the orchestrator prompt text has none of the banned words outside backticks", () => {
  const p = loadPrompt("orchestrator", tool);
  const text = [p.stable, ...p.dynamic].join("\n").replace(/`[^`]*`/g, " ").toLowerCase();
  const hits = BANNED.filter((w) => new RegExp(`\\b${w}\\b`).test(text));
  assert.deepEqual(hits, []);
});

test("the v2.1 prompt stays for the evals runner under its own name", () => {
  assert.equal(loadPrompt("orchestrator-v21").id, "orchestrator-v21");
});

test("CORE2-6: prompt and schema files are read only through readLive (dev hot reload, D-live1)", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("./prompts.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /readFileSync|statSync/, "no direct file read that would skip the mtime check");
  assert.match(src, /readLive\(join\(dir, "prompts", "system"/);
  assert.match(src, /readLive\(join\(dir, schema\), parseToolFile\)/);
  const a = loadPrompt("legality");
  const b = loadPrompt("legality");
  assert.equal(a.stable, b.stable);
  assert.equal(a.tool, b.tool, "an unchanged schema file is parsed once");
});
