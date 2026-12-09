// Tests for the event plans of a click and a typed value: plain data, no browser needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { editableCaret, keyEvents, nextEditableWay, pressEvents, splitPress, textHas, textIs, typeSteps, type EditableWay } from "./user-events.ts";

test("a click is the full pointer sequence of a real mouse click, in order", () => {
  assert.deepEqual(pressEvents(10, 20).map((e) => e.type), [
    "pointerover", "mouseover", "pointermove", "mousemove", "pointerdown", "mousedown", "pointerup", "mouseup", "click",
  ]);
});

test("every click event carries the point, and bubbles out of shadow roots", () => {
  for (const e of pressEvents(10, 20)) {
    assert.equal(e.init.clientX, 10, e.type);
    assert.equal(e.init.clientY, 20, e.type);
    assert.equal(e.init.bubbles, true, e.type);
    assert.equal(e.init.composed, true, e.type);
    assert.equal(e.init.button, 0, e.type);
  }
});

test("the button is down only between press and release, and the click counts as one click", () => {
  const by = new Map(pressEvents(1, 1).map((e) => [e.type, e]));
  assert.equal(by.get("pointermove")!.init.buttons, 0);
  assert.equal(by.get("pointerdown")!.init.buttons, 1);
  assert.equal(by.get("mousedown")!.init.buttons, 1);
  assert.equal(by.get("mouseup")!.init.buttons, 0);
  assert.equal(by.get("mousedown")!.init.detail, 1);
  assert.equal(by.get("click")!.init.detail, 1); // `el.click()` gives 0, which pages read as "not a mouse click"
});

test("pointer events (and the click, as in Chrome) are mouse pointer events", () => {
  for (const e of pressEvents(1, 1)) {
    const wantPointer = e.type.startsWith("pointer") || e.type === "click";
    assert.equal(e.pointer, wantPointer, e.type);
    if (e.pointer) assert.deepEqual([e.init.pointerType, e.init.isPrimary, e.init.pointerId], ["mouse", true, 1], e.type);
  }
});

test("the hover part of a click ends before the button goes down", () => {
  const { hover, press } = splitPress(pressEvents(1, 2));
  assert.deepEqual(hover.map((e) => e.type), ["pointerover", "mouseover", "pointermove", "mousemove"]);
  assert.deepEqual(press.map((e) => e.type), ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]);
});

test("a key press (the Enter / Space fallback of a click) is down, press, up, with the key's code", () => {
  assert.deepEqual(keyEvents("Enter").map((e) => e.type), ["keydown", "keypress", "keyup"]);
  for (const e of keyEvents("Enter")) assert.deepEqual([e.init.key, e.init.code, e.init.keyCode, e.init.bubbles, e.init.composed], ["Enter", "Enter", 13, true, true]);
  for (const e of keyEvents(" ")) assert.deepEqual([e.init.key, e.init.code, e.init.keyCode], [" ", "Space", 32]);
});

test("a typed value: key down, beforeinput, the value is set, input, key up", () => {
  const steps = typeSteps("abc");
  assert.deepEqual(steps.map((s) => ("set" in s ? "set" : s.type)), ["keydown", "beforeinput", "set", "input", "keyup"]);
});

test("the input events say text was inserted and carry it; the key is the last character", () => {
  const steps = typeSteps("abc");
  for (const s of steps) {
    if ("set" in s) continue;
    assert.equal(s.init.bubbles, true, s.type);
    assert.equal(s.init.composed, true, s.type);
    if (s.kind === "input") assert.deepEqual([s.init.inputType, s.init.data], ["insertText", "abc"], s.type);
    else assert.equal(s.init.key, "c", s.type);
  }
});

test("an empty value clears the field: no key, a delete input", () => {
  const steps = typeSteps("");
  assert.deepEqual(steps.map((s) => ("set" in s ? "set" : s.type)), ["beforeinput", "set", "input"]);
  for (const s of steps) if (!("set" in s) && s.kind === "input") assert.deepEqual([s.init.inputType, s.init.data], ["deleteContentBackward", null]);
});

// ── Rich text box (L3, WhatsApp's Lexical "Type a message" box) ─────────────
test("an empty rich text box gets a caret in its empty line; one with text gets all of it selected (the value replaces it)", () => {
  assert.equal(editableCaret(false), "empty_line");
  assert.equal(editableCaret(true), "select_all");
});

test("a rich text box: editing command, then paste, then beforeinput; a raw text node only when no editor owns the box", () => {
  assert.equal(nextEditableWay(undefined, false), "exec_command");
  assert.equal(nextEditableWay("exec_command", true), undefined, "the text shows in the box: done");
  assert.equal(nextEditableWay("exec_command", false), "paste");
  assert.equal(nextEditableWay("paste", false), "before_input");
  assert.equal(nextEditableWay("before_input", false), undefined, "an editor (Lexical) never gets a raw text node");
  assert.equal(nextEditableWay("before_input", false, false), "insert_node", "a plain contenteditable does");
  assert.equal(nextEditableWay("insert_node", false, false), undefined, "the last way: no loop");
});

test("the typed text counts only when it shows in the box (owner 6 Dec: 'it said typed, nothing was there')", () => {
  assert.equal(textHas("hi from finorch", "hi from finorch"), true);
  assert.equal(textHas("  hi   from\nfinorch ", "hi from finorch"), true);
  assert.equal(textHas("", "hi"), false);
  assert.equal(textHas("Type a message", "hi"), false);
  assert.equal(textHas("anything", ""), false);
});

test("every way ends and none of them sets the box's text directly", () => {
  const ways = new Set<EditableWay>();
  for (const took of [[false, false, false, false], [false, true], [true]]) {
    let way = nextEditableWay(undefined, false, false);
    for (const t of took) { if (!way) break; ways.add(way); way = nextEditableWay(way, t, false); }
    assert.equal(way, undefined);
  }
  assert.deepEqual([...ways].sort(), ["before_input", "exec_command", "insert_node", "paste"]);
  // `textContent =` replaces the editor's own nodes: Lexical / Draft lose the text or break (L3).
  const src = readFileSync(new URL("./execute.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /\.textContent\s*=[^=]/);
});

test("9 Dec: the read-back is exact: old text left in the box is not typed", () => {
  assert.equal(textIs("chinnu", "chinnu"), true);
  assert.equal(textIs("  chin\nnu ", "chin nu"), true);
  assert.equal(textIs("hichinnu", "chinnu"), false, "the old text stayed and the new was added");
  assert.equal(textIs("hi chinnu", "chinnu"), false);
  assert.equal(textIs("", "chinnu"), false);
});
