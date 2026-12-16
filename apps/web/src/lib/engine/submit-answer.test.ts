// Live run 9 (demoqa-text, msg-send): demoqa's own text-box markup through the real page reader (jsdom -> fromDom -> snapshot):
// the output box Submit writes is value-blind text, so code reads the answer by counting text rows, never by reading them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { fromDom, snapshot, toBudgetTable, type DomLike } from "@orchesh/snapshot";
import { answeredLast, answeredOnPage, showsError, textRows } from "./submit-answer";
import { finalIntent } from "./guard";

const FORM = (emailClass: string, output: string) => `<form id="userForm">
<div id="userName-wrapper"><label class="form-label" id="userName-label">Full Name</label><input placeholder="Full Name" type="text" id="userName" class="mr-sm-2 form-control"></div>
<div id="userEmail-wrapper"><label class="form-label" id="userEmail-label">Email</label><input placeholder="name@example.com" type="email" id="userEmail" class="${emailClass}"></div>
<div id="currentAddress-wrapper"><label class="form-label" id="currentAddress-label">Current Address</label><textarea placeholder="Current Address" id="currentAddress" class="form-control"></textarea></div>
<button id="submit" type="button" class="btn btn-primary">Submit</button>
<div class="mt-4 row" id="output">${output}</div></form>`;
const OUT = `<div class="border col-md-12 col-sm-12"><p id="name" class="mb-1">Name:Test User</p><p id="email" class="mb-1">Email:test.user@example.com</p><p class="mb-1" id="currentAddress">Current Address :12 Test Street, Hyderabad </p></div>`;
const read = (html: string) => snapshot(fromDom(new JSDOM(`<!doctype html><body>${html}</body>`).window.document.body as unknown as DomLike), { url: "https://demoqa.com/text-box" }).snapshot;

test("live run 9: demoqa's output box after Submit is the answer: same page, more text rows, no error", () => {
  const before = read(FORM("mr-sm-2 form-control", ""));
  const after = read(FORM("mr-sm-2 form-control", OUT));
  assert.equal(after.page_sig, before.page_sig, "the output box adds no control: the same page");
  assert.ok(textRows(after) > textRows(before));
  assert.equal(answeredOnPage(textRows(before), before.page_sig, after), true);
  // The answer stays value-blind: the typed values never reach the explorer's table.
  assert.doesNotMatch(toBudgetTable(after).text, /Test User|test\.user|Hyderabad/);
});

test("live run 9: a refused email (field-error, no output), the page before Submit, or another page is no answer", () => {
  const before = read(FORM("mr-sm-2 form-control", ""));
  const refused = read(FORM("mr-sm-2 field-error form-control", ""));
  assert.equal(showsError(refused), true);
  assert.equal(answeredOnPage(textRows(before), before.page_sig, refused), false);
  assert.equal(answeredOnPage(textRows(before), before.page_sig, before), false, "nothing new");
  const both = read(FORM("mr-sm-2 field-error form-control", OUT));
  assert.equal(answeredOnPage(textRows(before), before.page_sig, both), false, "new text with a field in error is no answer");
  assert.equal(answeredOnPage(textRows(before), "0000000000000000", read(FORM("mr-sm-2 form-control", OUT))), false, "another page");
  assert.equal(answeredOnPage(undefined, before.page_sig, read(FORM("mr-sm-2 form-control", OUT))), false, "no count kept: no answer");
});

test("live run 9: the answer stands only while it is the last step and the tab is on that page", () => {
  const a = { at: 5, sig: "abc" };
  assert.equal(answeredLast(a, 5, { page_sig: "abc" }), true);
  assert.equal(answeredLast(a, 6, { page_sig: "abc" }), false, "a step saved after it");
  assert.equal(answeredLast(a, 5, { page_sig: "def" }), false, "the tab moved on");
  assert.equal(answeredLast(undefined, 5, { page_sig: "abc" }), false);
  assert.match(finalIntent("fill the form and submit", false, false, true), /Code fact: the last step pressed Submit/);
  assert.doesNotMatch(finalIntent("fill the form and submit"), /Code fact/);
});
