import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

// Avatar assets written by fix-kit/design/avatars/mascot.py (SPEC-2 §3.1).
const root = resolve(import.meta.dirname, "../../../..");
const index = JSON.parse(
  readFileSync(resolve(root, "fix-kit/design/avatars/svg/index.json"), "utf8"),
) as { file: string; role: string }[];

test("index.json lists 11 avatars: Orchesh, 6 agents, 4 helpers", () => {
  assert.equal(index.length, 11);
  assert.equal(index.filter((a) => a.role === "orchestrator").length, 1);
  assert.equal(index.filter((a) => a.role === "agent").length, 6);
  assert.equal(index.filter((a) => a.role === "helper").length, 4);
});

test("every listed avatar exists in the web app and the extension", () => {
  for (const { file } of index) {
    assert.ok(existsSync(resolve(root, "apps/web/public/avatars", file)), `web: ${file}`);
    assert.ok(existsSync(resolve(root, "apps/extension/static/avatars", file)), `extension: ${file}`);
  }
});
