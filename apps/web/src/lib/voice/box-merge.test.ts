/** U11 (D-170): live voice words go into the order box at the caret; what the user typed stays. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { placeVoiceText, trackEdit, type Region } from "./box-merge";

test("words appear at the caret and each partial replaces the last one", () => {
  let r: Region = { at: 8, len: 0 };
  let t = "pay rent";
  ({ text: t, region: r } = placeVoiceText(t, r, "to"));
  assert.equal(t, "pay rent to");
  ({ text: t, region: r } = placeVoiceText(t, r, "to ravi"));
  assert.equal(t, "pay rent to ravi");
  assert.deepEqual(r, { at: 8, len: 8 });
});

test("caret in the middle: spaces on both sides, the rest of the text stays", () => {
  const { text } = placeVoiceText("hello world", { at: 5, len: 0 }, "big");
  assert.equal(text, "hello big world");
  assert.equal(placeVoiceText("hello ", { at: 6, len: 0 }, " there ").text, "hello there");
  assert.equal(placeVoiceText("", { at: 0, len: 0 }, "hi").text, "hi");
});

test("an empty partial leaves the box as the user had it", () => {
  const a = placeVoiceText("pay rent", { at: 8, len: 0 }, "to ravi");
  assert.deepEqual(placeVoiceText(a.text, a.region, "  "), { text: "pay rent", region: { at: 8, len: 0 } });
});

test("user edits BEFORE the caret are kept and the voice words move with them", () => {
  let { text, region } = placeVoiceText("pay rent", { at: 8, len: 0 }, "to ravi");
  const typed = `Please ${text}`;
  const e = trackEdit(text, typed, region);
  assert.equal(e.cut, false);
  ({ text, region } = placeVoiceText(typed, e.region, "to ravi today"));
  assert.equal(text, "Please pay rent to ravi today");
  // delete a word before the voice words
  const del = text.replace("Please ", "");
  const d = trackEdit(text, del, region);
  assert.equal(placeVoiceText(del, d.region, "to ravi today now").text, "pay rent to ravi today now");
});

test("user edits AFTER the voice words are kept", () => {
  let { text, region } = placeVoiceText("hello world", { at: 5, len: 0 }, "big");
  const typed = `${text}!`;
  const e = trackEdit(text, typed, region);
  assert.equal(e.cut, false);
  ({ text, region } = placeVoiceText(typed, e.region, "big blue"));
  assert.equal(text, "hello big blue world!");
});

test("an edit INSIDE the voice words: the user owns them; new words start after", () => {
  const a = placeVoiceText("pay", { at: 3, len: 0 }, "rent to ravy");
  const fixed = a.text.replace("ravy", "ravi");
  const e = trackEdit(a.text, fixed, a.region);
  assert.equal(e.cut, true);
  assert.deepEqual(e.region, { at: fixed.length, len: 0 });
  assert.equal(placeVoiceText(fixed, e.region, "today").text, "pay rent to ravi today");
});

test("no change: same region", () => {
  const r = { at: 2, len: 3 };
  assert.deepEqual(trackEdit("ab cd", "ab cd", r), { region: r, cut: false });
});

test("the box limit (400) is kept: voice words are cut to fit", () => {
  const before = "x".repeat(395);
  const { text, region } = placeVoiceText(before, { at: 395, len: 0 }, "one two three", 400);
  assert.ok(text.length <= 400);
  assert.equal(text, `${before} one`);
  assert.equal(region.len, 4);
});
