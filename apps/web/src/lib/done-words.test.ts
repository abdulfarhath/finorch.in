import assert from "node:assert/strict";
import { test } from "node:test";
import { DONE_MAX_WORDS, isDoneWords, normaliseDone } from "./done-words";

test("F4: the owner's done words count, any case, with punctuation", () => {
  for (const w of ["done", "did it", "i did it", "ok done", "done it", "opened it", "clicked it", "finished it", "yes done"]) {
    assert.equal(isDoneWords(w), true, w);
    assert.equal(isDoneWords(`  ${w.toUpperCase()}!! `), true, `${w} upper + marks`);
  }
  assert.equal(isDoneWords("Did it."), true);
  assert.equal(isDoneWords("done 👍"), true);
  assert.equal(isDoneWords("it’s done"), true, "curly quote");
  assert.equal(isDoneWords("ok, done"), true);
});

test("F4: a longer instruction or another short message is never done", () => {
  for (const w of [
    "done, now click send", "click on chinnu", "did it but nothing happened", "not done", "done?? no wait it failed",
    "open the chat with chinnu", "search chinnu", "no", "stop", "", "   ", "remember always click send", "ok search again",
  ]) assert.equal(isDoneWords(w), false, w);
});

test("F4: at most 4 words", () => {
  assert.equal(DONE_MAX_WORDS, 4);
  assert.equal(isDoneWords("ok i did it"), true);
  assert.equal(isDoneWords("ok i did it now"), false);
  assert.equal(isDoneWords("done ".repeat(20)), false);
});

test("normaliseDone: marks and spaces go, letters stay", () => {
  assert.equal(normaliseDone("  OK,   Done!! "), "ok done");
  assert.equal(normaliseDone("‘done’"), "done");
});

test("review 6 Dec: 'ok', 'okay', 'finished' and 'i am done' are not done words (they also mean 'I read it' or 'I give up')", () => {
  for (const w of ["ok", "okay", "OK!", "finished", "i am done", "I'm done"]) assert.equal(isDoneWords(w), false, w);
});
