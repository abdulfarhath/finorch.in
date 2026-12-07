import { test } from "node:test";
import assert from "node:assert/strict";
import { directBoxOk } from "./training";

const box = (action?: string) => ({ role: "textbox" as const, search: true as const, enter: true as const, action });

test("CORE3-B5: a form action matches the template path only at a / boundary", () => {
  assert.equal(directBoxOk(box("/results"), "/results"), true);
  assert.equal(directBoxOk(box("/s/:id"), "/s"), true, "Amazon's /s/ref=... is below /s");
  assert.equal(directBoxOk(box("/results2"), "/results"), false, "a sibling path is another form");
  assert.equal(directBoxOk(box("/search2"), "/search"), false);
  assert.equal(directBoxOk(box(undefined), "/results"), true, "an old extension sends no action");
});

test("CORE3-B5: a template at the site root never accepts every action", () => {
  assert.equal(directBoxOk(box("/"), "/"), true);
  assert.equal(directBoxOk(box("/orders/search"), "/"), false);
});
