// Tests for the event plans of a click and a typed value: plain data, no browser needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pressEvents, typeSteps } from "./user-events.ts";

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
