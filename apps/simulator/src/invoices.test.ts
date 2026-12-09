// Tests for the synthetic invoice list (feature #7 bench page).
import assert from "node:assert/strict";
import { test } from "node:test";
import { INVOICE_PAGE_SIZE, invoices, invoicesPage } from "./invoices.ts";

const page = (q: string, o = {}) => invoicesPage(new URL(`http://books.test/invoices${q}`), o).html;

test("25 invoices over 3 pages; Next page is disabled on the last page only", () => {
  assert.equal(invoices().length, 25);
  const p1 = page("");
  assert.match(p1, /name="page" value="2">Next page</);
  assert.equal((p1.match(/<tr><td>/g) ?? []).length, INVOICE_PAGE_SIZE);
  const p3 = page("?page=3");
  assert.match(p3, /<button type="button" disabled>Next page<\/button>/);
  assert.equal((p3.match(/<tr><td>/g) ?? []).length, 5);
  assert.match(p3, /Demo Traders 25/);
});

test("Indian grouping in amounts; v2 renames and moves the amount column; bad puts two bad cells", () => {
  assert.equal(invoices()[99] ?? null, null);
  assert.match(invoices({ total: 100 })[99]!.amount, /^1,24,450\.00$/);
  assert.match(page("", { layout: "v2" }), /<th scope="col">Invoice amount<\/th><th scope="col">Invoice No/);
  const bad = invoices({ bad: true });
  assert.equal(bad[3]!.amount, "12,3a4.00");
  assert.equal(bad[6]!.date, "31/02/2026");
});

test("other paths are 404", () => {
  assert.equal(invoicesPage(new URL("http://books.test/x")).status, 404);
});
