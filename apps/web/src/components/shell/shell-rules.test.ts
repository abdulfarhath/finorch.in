/**
 * M4 W4 / W6: the right panel shows only when needed; the extension status is loud only when broken.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { extLevel, showPanel, tokens } from "./shell-rules";

const idle = { path: "/", open: 0, liveRuns: 0, localLive: false };

test("no panel when nothing needs you and nothing is live", () => {
  assert.equal(showPanel(idle), false);
});

test("panel when something needs you, a run is live, or the chat just started one", () => {
  assert.equal(showPanel({ ...idle, open: 1 }), true);
  assert.equal(showPanel({ ...idle, liveRuns: 2 }), true);
  assert.equal(showPanel({ ...idle, localLive: true }), true);
  assert.equal(showPanel({ ...idle, path: "/agents", open: 1 }), true);
});

test("never on settings, states or a run page, even when something is live", () => {
  const busy = { open: 3, liveRuns: 1, localLive: true };
  for (const path of ["/settings", "/settings/keys", "/states", "/runs/0f3a"]) {
    assert.equal(showPanel({ ...busy, path }), false, path);
  }
  // /runs (the list) is not a run page
  assert.equal(showPanel({ ...busy, path: "/runs" }), true);
  // a path that only starts with the same letters is not the settings page
  assert.equal(showPanel({ ...busy, path: "/settingsx" }), true);
});

test("extension status: quiet when fine, banner when broken", () => {
  const quiet = { connected: "Extension connected.", connecting: "Connecting the extension…" };
  assert.equal(extLevel("", quiet), "none");
  assert.equal(extLevel("Extension connected.", quiet), "ok");
  assert.equal(extLevel("Connecting the extension…", quiet), "connecting");
  assert.equal(extLevel("Extension not found in this browser: install it.", quiet), "broken");
  assert.equal(extLevel("Could not connect the extension: too many tries.", quiet), "broken");
});

test("tokens format", () => {
  assert.deepEqual(tokens(1_240_000), { value: "1.24", unit: "m" });
  assert.deepEqual(tokens(4_500), { value: "4.5", unit: "k" });
  assert.deepEqual(tokens(12), { value: "12", unit: "" });
});
