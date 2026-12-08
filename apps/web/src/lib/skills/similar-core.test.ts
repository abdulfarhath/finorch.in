import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { cosine, embed, LIKELY, skillDoc, tokens } from "./similar-core";
import { FIXTURE_ORDERS, FIXTURE_SKILLS, HELD_OUT_ORDERS } from "./similar.fixtures";

test("tokens are plain words: no synonym folding, no filler drop; a template is no word", () => {
  assert.deepEqual(tokens("ping chinnu on wa"), ["ping", "chinnu", "on", "wa"]);
  assert.deepEqual(tokens("the {contact} row"), ["the", "row"], "a template is no word");
  assert.deepEqual(tokens("Download GSTR-2B"), ["download", "gstr-2b", "gstr", "2b"]);
});

test("owner rule: no hand-written word table in similar-core.ts", () => {
  const src = readFileSync(new URL("./similar-core.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /CONCEPTS|FILLER|WORD_TO_CONCEPT|c:msg|bhejo/, "no concept or filler table");
  // No array or set literal of 5+ words (a word list in disguise).
  assert.doesNotMatch(src, /\[\s*(?:"[a-z-]+"\s*,\s*){5,}/, "no list of words");
  // A synonym is NOT folded: "message" and "msg" share no word, so the same-meaning pair scores low.
  assert.ok(cosine(embed("msg chinnu"), embed("Chat message sending")) < LIKELY, "no synonym table: shared letters only");
});

test("embed is deterministic, unit length, and empty text is the zero vector", () => {
  const a = embed("msg chinnu"), b = embed("msg chinnu");
  assert.deepEqual(a, b);
  assert.ok(Math.abs(cosine(a, a) - 1) < 1e-9);
  assert.equal(cosine(embed("   "), a), 0);
});

test("the skill text holds labels only (no site keys, no values)", () => {
  const d = skillDoc({ name: "Chat message sending", sites: ["web.whatsapp.com"], steps: [{ target: { label: ["Search"] } }, { target: { label: ["#k9"] } }, { op: "WAIT" }] });
  assert.equal(d, "Chat message sending . web.whatsapp.com . Search");
});

test("accuracy floor (no word lists, honest numbers measured 8 Dec 2026): tuning 23/44, held out 16/20 at the hint bar", () => {
  const vs = FIXTURE_SKILLS.map((s) => ({ id: s.id, vec: embed(s.doc) }));
  const score = (list: { order: string; want: string | null }[]) => list.filter((o) => {
    const best = vs.map((s) => ({ id: s.id, sc: cosine(embed(o.order), s.vec) })).sort((a, b) => b.sc - a.sc)[0]!;
    return (best.sc >= LIKELY ? best.id : null) === o.want;
  }).length;
  assert.ok(score(FIXTURE_ORDERS) >= 23, `tuning ${score(FIXTURE_ORDERS)}/${FIXTURE_ORDERS.length}`);
  assert.ok(score(HELD_OUT_ORDERS) >= 16, `held out ${score(HELD_OUT_ORDERS)}/${HELD_OUT_ORDERS.length}`);
});
