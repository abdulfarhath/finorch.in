import assert from "node:assert/strict";
import { test } from "node:test";
import { landedThenLeft } from "./act-reply.ts";

const MAIN = { url: "https://en.wikipedia.org/wiki/Main_Page", status: "complete" };
const ARTICLE = { url: "https://en.wikipedia.org/wiki/Charminar", status: "complete" };

test("live run 12 wiki-open-l3: a search Enter that navigated before the reply got out is an act that landed", () => {
  const closed = new Error("A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received");
  assert.equal(landedThenLeft(closed, MAIN, ARTICLE), true);
  assert.equal(landedThenLeft(new Error("The message port closed before a response was received."), MAIN, { ...MAIN, status: "loading" }), true);
  assert.equal(landedThenLeft(new Error("The page keeping the extension port is moved into back/forward cache, so the message channel is closed."), MAIN, ARTICLE), true);
});

test("an act that never reached a page, or a page that did not move, stays no_page", () => {
  assert.equal(landedThenLeft(new Error("Could not establish connection. Receiving end does not exist."), MAIN, ARTICLE), false, "no content script: the act did not run");
  assert.equal(landedThenLeft(new Error("The message port closed before a response was received."), MAIN, MAIN), false, "same page, not loading: the listener just did not answer");
  assert.equal(landedThenLeft(new Error("The message port closed before a response was received."), MAIN, null), false, "the tab is gone");
  assert.equal(landedThenLeft(new Error("The message port closed before a response was received."), null, ARTICLE), false, "no address before: unknown");
  assert.equal(landedThenLeft(undefined, MAIN, ARTICLE), false);
});
