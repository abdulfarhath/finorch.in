/**
 * D-fetchflow1: markup of the fetch flow. Nothing without a real fetch; one row per source with its logo tile, name
 * and count; the FINORCH box with its fields; "Ready for you" when done; a failed line's card and retry chip; the
 * folded line; reduced motion draws no moving dots.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { FetchEvent } from "@orchesh/shared";
import { EMPTY_FLOW, LINGER_MS, flowFrom } from "@/lib/fetch-flow/state";
import { FetchFlow } from "./FetchFlow";

const html = (state = EMPTY_FLOW, o: { now?: number; motion?: boolean; retry?: boolean } = {}) =>
  renderToStaticMarkup(createElement(FetchFlow, {
    state, now: o.now ?? 0, motion: o.motion ?? true, ...(o.retry === false ? {} : { onRetry: async () => null }),
  }));
const start = (id: string, source: "outlook" | "sharepoint" | "gmail" | "upload", at = 0): FetchEvent => ({ type: "start", id, chatId: null, source, app: source, at });
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

test("no real fetch: nothing is drawn", () => {
  assert.equal(html(), "");
});

test("a running flow: rows, logo tiles, counts, moving dots, the FINORCH box and its fields", () => {
  const s = flowFrom([
    start("f_out001", "outlook"), { type: "item", id: "f_out001", unit: "mail", title: "GST notice" }, { type: "item", id: "f_out001", unit: "mail", title: "b" },
    { type: "item", id: "f_out001", unit: "mail", title: "c" },
    { type: "field", id: "f_out001", key: "k1", label: "GSTIN", state: "done" }, { type: "field", id: "f_out001", key: "k2", label: "Invoice total", state: "reading" },
    start("f_sp0001", "sharepoint"),
  ]);
  const h = html(s);
  assert.match(h, /aria-label="Data FINORCH reads now"/);
  assert.match(h, /Getting your data/);
  assert.match(h, /class="ff-logo is-tile"[^>]*>Ol</);
  assert.match(h, /class="ff-logo is-tile"[^>]*>Sp</);
  assert.match(h, /Outlook<\/span><span class="ff-note">3 mails/);
  assert.match(h, /SharePoint<\/span><span class="ff-note">connecting/);
  assert.equal(count(h, /class="ff-dot"/g), 6, "the moving Outlook line and the wire to you (FINORCH reads); none on the connecting line");
  assert.match(h, /class="ff-wire is-dashed"/);
  assert.match(h, /ff-hub is-reading/);
  assert.match(h, /GSTIN/);
  assert.match(h, /Invoice total/);
  assert.match(h, /Working/);
  assert.doesNotMatch(h, /GST notice/, "titles show only when the source is tapped");
});

test("done: green line and Ready for you", () => {
  const s = flowFrom([start("f_gm0001", "gmail"), { type: "item", id: "f_gm0001", unit: "mail", title: "a" }, { type: "done", id: "f_gm0001", at: 10 }]);
  const h = html(s, { now: 10 });
  assert.match(h, /class="ff-wire is-done"/);
  assert.match(h, /ff-out is-ready/);
  assert.match(h, /Ready for you/);
});

test("error: red line with ✕, a card and a retry chip (no chip without a retry path)", () => {
  const s = flowFrom([start("f_out001", "outlook"), { type: "error", id: "f_out001", why: "connect", retry: true, at: 3 }]);
  const h = html(s, { now: 3 });
  assert.match(h, /class="ff-wire is-error"/);
  assert.match(h, /✕/);
  assert.match(h, /role="alert"/);
  assert.match(h, /Connect this app again, then try again\./);
  assert.match(h, /class="ff-chip"/);
  assert.match(h, /Try again/);
  assert.doesNotMatch(html(s, { now: 3, retry: false }), /class="ff-chip"/);
});

test("folded: one line; a failed source keeps its card", () => {
  const s = flowFrom([
    start("f_out001", "outlook"), { type: "item", id: "f_out001", unit: "mail", title: "a" }, { type: "item", id: "f_out001", unit: "mail", title: "b" },
    { type: "item", id: "f_out001", unit: "mail", title: "c" }, { type: "done", id: "f_out001", at: 0 },
    start("f_up0001", "upload"), { type: "item", id: "f_up0001", unit: "file", title: "x.pdf" }, { type: "item", id: "f_up0001", unit: "file", title: "y.pdf" },
    { type: "done", id: "f_up0001", at: 0 },
  ]);
  const h = html(s, { now: LINGER_MS });
  assert.match(h, /class="ff-fold"/);
  assert.match(h, /Read 3 mails, 2 files\./);
  assert.doesNotMatch(h, /ff-grid/);
  const f = flowFrom([start("f_gm0001", "gmail"), { type: "error", id: "f_gm0001", why: "failed", retry: true, at: 0 }], s);
  assert.match(html(f, { now: LINGER_MS }), /1 source did not work\.[\s\S]*Try again/);
});

test("reduced motion: no moving dots and no pulse; the state shows as a mark", () => {
  const s = flowFrom([start("f_out001", "outlook"), { type: "item", id: "f_out001", unit: "mail", title: "a" }, { type: "field", id: "f_out001", key: "k", label: "GSTIN", state: "reading" }]);
  const h = html(s, { motion: false });
  assert.equal(count(h, /class="ff-dot"/g), 0);
  assert.doesNotMatch(h, /is-reading/);
  assert.match(h, /class="ff-mark">●/);
  assert.match(h, /lp-sec ff is-still/);
  // with motion the ● is there too (CSS shows it only with prefers-reduced-motion, also before the script runs)
  assert.match(html(s), /class="ff-dot"[\s\S]*class="ff-mark">●/);
});
