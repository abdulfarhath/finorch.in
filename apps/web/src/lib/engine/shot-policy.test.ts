import assert from "node:assert/strict";
import { test } from "node:test";
import { DONE_LOOKS_MAX, doneLookAllowed, shotNeededForExplore } from "./shot-policy";

test("lean tab: a clean routine step takes no screenshot; a failure, a note or the ladder does", () => {
  assert.equal(shotNeededForExplore({ tries: 0 }), false);
  assert.equal(shotNeededForExplore({ tries: 1 }), true);
  assert.equal(shotNeededForExplore({ tries: 0, lastError: "x" }), true);
  assert.equal(shotNeededForExplore({ tries: 0, ladder: { kind: "stuck" } }), true);
});

test("lean tab: at most two end-of-task looks per run", () => {
  assert.equal(DONE_LOOKS_MAX, 2);
  assert.equal(doneLookAllowed(0), true);
  assert.equal(doneLookAllowed(1), true);
  assert.equal(doneLookAllowed(2), false);
});

test("D-fastA: the table is thin (screenshot needed) only when most clickables have no name", async () => {
  const { tableThin, THIN_MIN_CLICKABLES } = await import("./shot-policy");
  const named = { els: [{ role: "button", label: "Send" }, { role: "link", label: "Home" }, { role: "button", label: "New chat" }, { role: "textbox" }] };
  assert.equal(tableThin(named), false, "a page of named controls is read from the table");
  const icons = { els: [{ role: "button" }, { role: "button", label: " " }, { role: "link", label: "Help" }, { role: "textbox", label: "Message" }] };
  assert.equal(tableThin(icons), true, "an icon-only toolbar needs the picture");
  assert.equal(tableThin({ els: [{ role: "button" }, { role: "textbox" }] }), false, `fewer than ${THIN_MIN_CLICKABLES} clickables: not judged`);
  assert.equal(tableThin({ els: [{ role: "button" }, { role: "button", label: "Next" }, { role: "link", label: "Help" }] }), false, "one icon among named controls: the table is enough");
  assert.equal(tableThin({ els: [{ role: "text" }, { role: "text" }, { role: "text" }, { role: "textbox" }] }), false, "text and fields are not clickables");
  assert.equal(tableThin({ els: [{ role: "text", drag: true as const }, { role: "text", drag: true as const }, { role: "button", label: "Done" }] }), true, "unnamed drag tiles count");
});
