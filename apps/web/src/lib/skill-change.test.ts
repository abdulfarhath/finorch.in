import assert from "node:assert/strict";
import { test } from "node:test";
import type { SkillContent } from "@orchesh/db";
import { diffText } from "./skill-change";

const base = { recipe: { name: "x", domains: ["a.test"], steps: [] }, fieldmap: {}, gates: [] } as unknown as SkillContent;

test("diffText names added and removed rules (owner words only)", () => {
  const after: SkillContent = { ...base, rules: { v: 1, failure: [{ id: "f1", when: { text: "No records found" }, outcome: "nothing to download" }], check: [{ id: "c1", expect: { text: "Acknowledgement number", role: "text" } }] } };
  const d = diffText(base, after);
  assert.match(d, /new stop rule "No records found" -> nothing to download/);
  assert.match(d, /new end check "Acknowledgement number" as text/);
  assert.match(diffText(after, base), /removed end check "Acknowledgement number" as text/);
  assert.equal(diffText(after, after), "no structural change");
});
