// loop 10.3 (SPEC-2 §2): the app's routing prompt is `orchestrator.md` and its words for the user are the new ones.
// Card kinds and tool names in backticks are internal names and may keep the old words (`teach`, `agent_suggest`).
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadPrompt, loadPromptFrom, schemaPath } from "./prompts.ts";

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

// D-rev15: a real hot-reload test in a temp repo root (no source-text check), and the schema path guard.
const PROMPT = (version: string, schema: string, text: string) =>
  `---\nid: legality\nversion: ${version}\nmodel_class: small\nschema: ${schema}\n---\n# Role\n${text}\n\n# Input\n{{page}}\n`;
const touch = (f: string, text: string, sec: number) => {
  writeFileSync(f, text);
  utimesSync(f, sec, sec);
};

test("dev: an edited prompt file and an edited schema file are used on the next loadPrompt (no restart)", () => {
  const root = mkdtempSync(join(tmpdir(), "prompts-"));
  try {
    mkdirSync(join(root, "prompts", "system"), { recursive: true });
    mkdirSync(join(root, "prompts", "schemas"), { recursive: true });
    const md = join(root, "prompts", "system", "legality.md");
    const js = join(root, "prompts", "schemas", "t.schema.json");
    touch(md, PROMPT("1", "prompts/schemas/t.schema.json", "old words"), 1_000_000);
    touch(js, JSON.stringify({ title: "verdict", type: "object", properties: { a: { type: "string" } } }), 1_000_000);
    const a = loadPromptFrom(root, "legality");
    assert.equal(a.stable, "# Role\nold words");
    assert.equal(a.version, "1");
    assert.deepEqual(Object.keys((a.tool.input_schema as { properties: object }).properties), ["a"]);
    touch(md, PROMPT("2", "prompts/schemas/t.schema.json", "new words"), 1_000_100);
    touch(js, JSON.stringify({ title: "verdict", type: "object", properties: { b: { type: "string" } } }), 1_000_100);
    const b = loadPromptFrom(root, "legality");
    assert.equal(b.stable, "# Role\nnew words", "the prompt edit is read");
    assert.equal(b.version, "2");
    assert.deepEqual(Object.keys((b.tool.input_schema as { properties: object }).properties), ["b"], "the schema edit is read");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a front matter schema path outside prompts/schemas/ is refused", () => {
  const root = mkdtempSync(join(tmpdir(), "prompts-"));
  try {
    mkdirSync(join(root, "prompts", "system"), { recursive: true });
    mkdirSync(join(root, "prompts", "schemas"), { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ title: "x", type: "object" }));
    const md = join(root, "prompts", "system", "legality.md");
    for (const bad of ["prompts/schemas/../../package.json", "package.json", "prompts/system/x.json", "../package.json"]) {
      touch(md, PROMPT("1", bad, "words"), 2_000_000 + bad.length);
      assert.throws(() => loadPromptFrom(root, "legality"), /schema path/, bad);
    }
    assert.throws(() => schemaPath(root, "prompts/schemas/a/../../x.json"), /"\.\." is not allowed/);
    assert.equal(schemaPath(root, "prompts/schemas/ok.schema.json"), join(root, "prompts", "schemas", "ok.schema.json"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
