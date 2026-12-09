// fix7 (LOW-2): a step with `saves_file`: the file replaces the page-change check only; a field error still stops.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fingerprint } from "@orchesh/resolver";
import type { RecipeStep } from "@orchesh/shared";
import type { SnapEl, Snapshot } from "@orchesh/snapshot";
import { fileStepCheck, v4Check } from "./replay-v4";

const snap = (els: Omit<SnapEl, "id">[]): Snapshot => ({ page_sig: "aaaaaaaaaaaaaaaa", url_path: "/", els: els.map((e, id) => ({ id, ...e })), text_hashes: [] });
const btn = { role: "button", label: "Download statement" } as const;
const before = snap([btn]);
const step = { id: "s01", intent: "download", page: "aaaaaaaaaaaaaaaa", op: "CLICK", target: { role: "button", label: ["Download statement"] }, expect: { no_field_error: true }, saves_file: "file.download_statement", gate: null, by: "ai" } as unknown as RecipeStep;
const fp = fingerprint(before, before.els[0]!);
const check = (file: { arrived: boolean }, after: Snapshot) => fileStepCheck(v4Check({ pages: {} } as never, () => undefined), file)(step, after, fp);

test("saves_file step: file arrived and the page is clean passes; no file is expect_failed", () => {
  assert.deepEqual(check({ arrived: true }, before), { ok: true });
  const c = check({ arrived: false }, before);
  assert.equal(c.ok, false);
  assert.equal(c.ok === false && c.failure, "expect_failed");
});

test("saves_file step: a field error after the click stops as field_error, file or not (never a re-click)", () => {
  const after = snap([btn, { role: "error", label: "Select a period" }]);
  for (const arrived of [true, false]) {
    const c = check({ arrived }, after);
    assert.equal(c.ok, false, `arrived=${arrived}`);
    assert.equal(c.ok === false && c.failure, "field_error", `arrived=${arrived}`);
  }
});
