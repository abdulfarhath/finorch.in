// CORE2-6 (D-live1): the BuildBadge words and the stale line.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { BuildInfo } from "@orchesh/shared";
import { buildView } from "./build-view.ts";

const info = (o: Partial<BuildInfo> = {}): BuildInfo => ({
  id: "310a956+dirty@1206-143205", sha: "310a956", dirty: true, started_at: "2026-12-06T14:32:05.000Z", min_ext_version: null, ...o,
});
const hhmm = (iso: string) => iso.slice(11, 16);

test("nothing before the first answer", () => {
  assert.equal(buildView(null, null, hhmm), null);
});

test("small label: sha + dirty mark; title: full id and start time", () => {
  const v = buildView("310a956+dirty@1206-143205", info(), hhmm)!;
  assert.equal(v.label, "build 310a956+");
  assert.equal(v.title, "build 310a956+dirty@1206-143205 · started 14:32");
  assert.equal(v.stale, false);
  assert.equal(v.restart, false);
  assert.equal(buildView(null, info({ sha: null, dirty: false, id: "nogit@1206-143205" }), hhmm)!.label, "build no git");
});

test("another id than the page's first one = stale (reload line)", () => {
  assert.equal(buildView("310a956+dirty@1206-143205", info({ id: "310a956+dirty@1206-150000" }), hhmm)!.stale, true);
});

test("dev: HEAD moved since start = restart needed in the title", () => {
  const v = buildView(null, info({ head_moved: true }), hhmm)!;
  assert.equal(v.restart, true);
  assert.match(v.title, /server runs older code: restart needed$/);
});
