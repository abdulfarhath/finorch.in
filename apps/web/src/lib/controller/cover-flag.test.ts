// EXT (lane X): the cover boolean and the engine's gate-id mark (a shortcut until lane Y takes the flag).
import assert from "node:assert/strict";
import { test } from "node:test";
import { COVER_MARK } from "../engine/cover.ts";
import { gateWithCover, splitCover } from "./cover-flag.ts";

test("cover: true marks the gate id for the engine; no flag leaves it", () => {
  assert.equal(gateWithCover("g1", true), `g1${COVER_MARK}`);
  assert.equal(gateWithCover("g1", false), "g1");
  assert.equal(gateWithCover("g1", undefined), "g1");
  assert.equal(gateWithCover(`g1${COVER_MARK}`, true), `g1${COVER_MARK}`, "never marked twice");
});

test("a click is split into a plain gate id and a boolean", () => {
  assert.deepEqual(splitCover("g1", true), { gateId: "g1", cover: true });
  assert.equal(splitCover(`g1${COVER_MARK}`, false), null, "a marked id with cover: false is refused, not a cover");
  assert.deepEqual(splitCover("g1", undefined), { gateId: "g1", cover: false });
  assert.deepEqual(splitCover(`g1${COVER_MARK}`, undefined), { gateId: "g1", cover: true }, "an old card's marked id");
  assert.equal(typeof splitCover("g1", true)!.cover, "boolean");
});
