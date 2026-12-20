/** D-fetchflow1: an upload's events: the file, each found value's LABEL (never the value), done or error. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { FetchEvent } from "@orchesh/shared";
import { flowFrom, flowLines } from "./state";
import { FLOW_ID_RE, uploadFlow } from "./upload";

test("an upload with two found values: start, the file, fields reading then done, done", () => {
  const ev: FetchEvent[] = [];
  const f = uploadFlow((e) => ev.push(e), { id: "f_up123456", chatId: null, fileName: "Invoice March.pdf", now: () => 7 });
  f.start();
  const labels = [{ key: "session.gstin#0", label: "GSTIN" }, { key: "session.pan#1", label: "PAN" }];
  f.fields(labels, "reading");
  f.fields(labels, "done");
  f.done();
  assert.deepEqual(ev.map((e) => e.type), ["start", "item", "field", "field", "field", "field", "done"]);
  const line = flowLines(flowFrom(ev))[0]!;
  assert.equal(line.name, "Your files");
  assert.equal(line.phase, "done");
  assert.deepEqual(line.items, [{ unit: "file", title: "Invoice March.pdf" }]);
  assert.deepEqual(line.fields.map((x) => [x.label, x.done]), [["GSTIN", true], ["PAN", true]]);
});

test("a refused file is an error the page can retry", () => {
  const ev: FetchEvent[] = [];
  const f = uploadFlow((e) => ev.push(e), { id: "f_up654321", retryOf: "f_upold000", chatId: null, fileName: "x.exe" });
  f.start();
  f.error("file");
  assert.equal((ev[0] as Extract<FetchEvent, { type: "start" }>).retryOf, "f_upold000");
  assert.deepEqual(flowLines(flowFrom(ev))[0]!.failed, { id: "f_up654321", why: "file", retry: true, source: "upload" });
});

test("flow ids: f_ and 6 to 62 url-safe characters", () => {
  assert.match("f_abcdef", FLOW_ID_RE);
  assert.doesNotMatch("abcdef", FLOW_ID_RE);
  assert.doesNotMatch("f_a/b", FLOW_ID_RE);
});
