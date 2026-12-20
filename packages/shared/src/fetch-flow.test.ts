import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchTitle, sourceOfProvider, zFetchEvent } from "./fetch-flow.ts";
import { FETCH_FLOW_TERMS as T } from "./terms.ts";

test("D-fetchflow1: events parse, and a bad one is refused", () => {
  assert.ok(zFetchEvent.safeParse({ type: "start", id: "f_abc123", chatId: null, source: "outlook", app: "Outlook", at: 1 }).success);
  assert.ok(zFetchEvent.safeParse({ type: "item", id: "f_abc123", unit: "mail", title: "GST notice" }).success);
  assert.ok(!zFetchEvent.safeParse({ type: "item", id: "f_abc123", unit: "mail", title: "x".repeat(81) }).success);
  assert.ok(!zFetchEvent.safeParse({ type: "item", id: "f_abc123", unit: "mail", title: "a\u0000b" }).success);
  assert.ok(!zFetchEvent.safeParse({ type: "start", id: "bad id!", chatId: null, source: "outlook", app: "Outlook", at: 1 }).success);
  assert.ok(!zFetchEvent.safeParse({ type: "start", id: "f_abc123", chatId: null, source: "fax", app: "Fax", at: 1 }).success);
});

test("D-fetchflow1: providers map to source lines", () => {
  assert.equal(sourceOfProvider("outlook"), "outlook");
  assert.equal(sourceOfProvider("onedrive"), "onedrive");
  assert.equal(sourceOfProvider("gmail"), "gmail");
  assert.equal(sourceOfProvider("google-drive"), "gdrive");
  assert.equal(sourceOfProvider("zoho-books"), "other");
  assert.equal(sourceOfProvider("mcp:tools.example.com"), "other");
});

test("D-fetchflow1: titles are one line and at most 80 characters", () => {
  assert.equal(fetchTitle("  Invoice\n\tMarch  "), "Invoice March");
  assert.equal(fetchTitle("x".repeat(100)).length, 80);
  assert.equal(T.folded(["3 mails", "2 files"]), "Read 3 mails, 2 files.");
  assert.equal(T.unit(1, "mail"), "1 mail");
  assert.equal(T.unit(2, "item"), "2 values");
});
