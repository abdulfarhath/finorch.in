/** D-fetchflow1: the fetch-flow state machine (connect -> fetch -> read -> done, error -> retry, fold, reduced motion). */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { FetchEvent, FetchSource } from "@orchesh/shared";
import { EMPTY_FLOW, LINGER_MS, flowFrom, flowLines, flowMode, flowReduce, flowRunning, foldedText, lineMarks, lineNote, resultState } from "./state";

const CHAT = "0190a8b2-0000-7000-8000-000000000001";
const start = (id: string, source: FetchSource, at = 0, o: { app?: string; retryOf?: string } = {}): FetchEvent =>
  ({ type: "start", id, chatId: CHAT, source, app: o.app ?? source, at, ...(o.retryOf ? { retryOf: o.retryOf } : {}) });

test("one line goes connect -> fetch -> read -> done", () => {
  let s = flowReduce(EMPTY_FLOW, start("f_out01", "outlook"));
  assert.equal(flowLines(s)[0]!.phase, "connect");
  assert.equal(lineNote(flowLines(s)[0]!), "connecting");
  s = flowReduce(s, { type: "item", id: "f_out01", unit: "mail", title: "GST notice" });
  s = flowReduce(s, { type: "item", id: "f_out01", unit: "mail", title: "Invoice March" });
  assert.equal(flowLines(s)[0]!.phase, "fetch");
  assert.equal(lineNote(flowLines(s)[0]!), "2 mails");
  s = flowReduce(s, { type: "field", id: "f_out01", key: "session.outlook_mail_1", label: "Unread mail 1 (Outlook)", state: "reading" });
  const reading = flowLines(s)[0]!;
  assert.equal(reading.phase, "read");
  assert.deepEqual(reading.fields.map((f) => f.done), [false]);
  s = flowReduce(s, { type: "field", id: "f_out01", key: "session.outlook_mail_1", label: "Unread mail 1 (Outlook)", state: "done" });
  assert.deepEqual(flowLines(s)[0]!.fields.map((f) => f.done), [true]);
  assert.equal(resultState(flowLines(s)), "working");
  s = flowReduce(s, { type: "done", id: "f_out01", at: 100 });
  assert.equal(flowLines(s)[0]!.phase, "done");
  assert.equal(resultState(flowLines(s)), "ready");
  assert.equal(flowRunning(s), false);
});

test("lines are ordered by source and merged per source", () => {
  const s = flowFrom([
    start("f_gd0001", "gdrive"), start("f_out001", "outlook"), start("f_oth001", "other", 0, { app: "Zoho Books" }),
    start("f_out002", "outlook"), start("f_up0001", "upload"),
  ]);
  assert.deepEqual(flowLines(s).map((l) => l.key), ["outlook", "gdrive", "upload", "other:Zoho Books"]);
  assert.deepEqual(flowLines(s).map((l) => l.name), ["Outlook", "Google Drive", "Your files", "Zoho Books"]);
});

test("a OneDrive fetch that reads a SharePoint site moves to the SharePoint line", () => {
  const s = flowFrom([start("f_od0001", "onedrive"), { type: "source", id: "f_od0001", source: "sharepoint" }]);
  assert.equal(flowLines(s)[0]!.key, "sharepoint");
});

test("error shows a failed line with a retry; a retry replaces it and can finish", () => {
  let s = flowFrom([start("f_out01", "outlook"), { type: "error", id: "f_out01", why: "connect", retry: true, at: 5 }]);
  const l = flowLines(s)[0]!;
  assert.equal(l.phase, "error");
  assert.deepEqual(l.failed, { id: "f_out01", why: "connect", retry: true, source: "outlook" });
  assert.equal(resultState([l]), "none");
  // late events of an ended fetch are dropped
  assert.equal(flowReduce(s, { type: "item", id: "f_out01", unit: "mail", title: "late" }), s);
  s = flowReduce(s, start("f_out02", "outlook", 10, { retryOf: "f_out01" }));
  assert.equal(s.order.length, 1);
  assert.equal(flowLines(s)[0]!.phase, "connect");
  s = flowFrom([{ type: "item", id: "f_out02", unit: "mail", title: "a" }, { type: "done", id: "f_out02", at: 20 }], s);
  assert.equal(flowLines(s)[0]!.phase, "done");
  assert.equal(flowLines(s)[0]!.failed, undefined);
});

test("a replayed start (stream reconnect) changes nothing", () => {
  const s = flowFrom([start("f_out01", "outlook"), { type: "item", id: "f_out01", unit: "mail", title: "a" }]);
  assert.equal(flowReduce(s, start("f_out01", "outlook")), s);
});

test("the flow folds into one line after the linger time; a failed line stays open", () => {
  const s = flowFrom([
    start("f_out01", "outlook"), { type: "item", id: "f_out01", unit: "mail", title: "a" }, { type: "item", id: "f_out01", unit: "mail", title: "b" },
    { type: "item", id: "f_out01", unit: "mail", title: "c" }, { type: "done", id: "f_out01", at: 1000 },
    start("f_sp001", "sharepoint"), { type: "item", id: "f_sp001", unit: "file", title: "x.pdf" }, { type: "item", id: "f_sp001", unit: "file", title: "y.pdf" },
    { type: "done", id: "f_sp001", at: 1200 },
  ]);
  assert.equal(flowMode(EMPTY_FLOW, 0), "none");
  assert.equal(flowMode(s, 1200 + LINGER_MS - 1), "flow");
  assert.equal(flowMode(s, 1200 + LINGER_MS), "folded");
  assert.equal(foldedText(s), "Read 3 mails, 2 files.");
  const withFail = flowFrom([start("f_gm001", "gmail"), { type: "error", id: "f_gm001", why: "failed", retry: true, at: 1300 }], s);
  assert.equal(foldedText(withFail), "Read 3 mails, 2 files. 1 source did not work.");
  // values count when a tool names no items
  const vals = flowFrom([start("f_zb001", "other", 0, { app: "Zoho Books" }), { type: "field", id: "f_zb001", key: "k", label: "Invoices", state: "reading" }, { type: "done", id: "f_zb001", at: 1 }]);
  assert.equal(foldedText(vals), "Read 1 value.");
});

test("a running fetch keeps the flow open", () => {
  const s = flowFrom([start("f_out01", "outlook", 0)]);
  assert.equal(flowMode(s, 10 * 60_000), "flow");
});

test("chat filter: another chat's fetch is not shown", () => {
  const s = flowFrom([{ type: "start", id: "f_other1", chatId: "0190a8b2-0000-7000-8000-000000000099", source: "gmail", app: "Gmail", at: 0 }]);
  assert.equal(flowLines(s, CHAT).length, 0);
  assert.equal(flowMode(s, 0, CHAT), "none");
  assert.equal(flowLines(s).length, 1);
});

test("reduced motion: no moving dots, the same states as marks", () => {
  assert.deepEqual(lineMarks("fetch", true), { dots: 3, style: "moving", mark: "●" });
  assert.deepEqual(lineMarks("fetch", false), { dots: 0, style: "moving", mark: "●" });
  assert.deepEqual(lineMarks("read", false).dots, 0);
  assert.deepEqual(lineMarks("connect", true), { dots: 0, style: "dashed", mark: "○" });
  assert.deepEqual(lineMarks("done", true), { dots: 0, style: "done", mark: "✓" });
  assert.deepEqual(lineMarks("error", true), { dots: 0, style: "error", mark: "✕" });
});
