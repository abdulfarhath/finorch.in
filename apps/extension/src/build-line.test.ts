// CORE2-6 (D-live1): the side panel footer shows the extension's own version and the app's build id.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildLine, parseBuild } from "./build-line.ts";

const body = { id: "310a956+dirty@1206-143205", sha: "310a956", dirty: true, started_at: "2026-12-06T14:32:05.000Z", min_ext_version: null };

test("both ids: the extension version and the app build", () => {
  const l = buildLine("0.1.0", parseBuild(body));
  assert.equal(l.text, "extension 0.1.0 · app build 310a956+");
  assert.equal(l.title, "app build 310a956+dirty@1206-143205");
  assert.equal(l.warn, false);
});

test("app not reachable or a bad answer: only the extension version", () => {
  assert.equal(buildLine("0.1.0", null).text, "extension 0.1.0 · app not reachable");
  assert.equal(parseBuild({ ...body, id: "<b>x</b>" }), null, "the app answer is checked (zBuildInfo)");
  assert.equal(parseBuild("nope"), null);
});

test("the app needs a newer extension: one warning line", () => {
  const l = buildLine("0.1.0", parseBuild({ ...body, min_ext_version: "0.2.0" }));
  assert.equal(l.warn, true);
  assert.equal(l.text, "update the extension (the app needs 0.2.0 or newer)");
  assert.equal(buildLine("0.2.0", parseBuild({ ...body, min_ext_version: "0.2.0" })).warn, false);
});
