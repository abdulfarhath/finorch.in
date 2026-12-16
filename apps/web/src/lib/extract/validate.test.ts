import assert from "node:assert/strict";
import { test } from "node:test";
import type { MapColumn } from "@orchesh/shared";
import { MAX_PROBLEMS, dateOrderOf, parseDate, parseNumber, parsePercent, problemLines, validateRows } from "./validate.ts";

const col = (field: string, type: MapColumn["type"]): MapColumn => ({ header: field, field, type });
const COLS = [col("inv", "id"), col("date", "date"), col("amount", "money"), col("gst", "percent"), col("party", "text")];

test("numbers: Indian and western grouping, currency, signs, parentheses; a unit suffix is not stripped", () => {
  assert.equal(parseNumber("1,23,456.78"), 123456.78);
  assert.equal(parseNumber("123,456.78"), 123456.78);
  assert.equal(parseNumber("₹ 1,234"), 1234);
  assert.equal(parseNumber("$12.50"), 12.5);
  assert.equal(parseNumber("-1,000"), -1000);
  assert.equal(parseNumber("1,000-"), -1000);
  assert.equal(parseNumber("(2,500.00)"), -2500);
  assert.equal(parseNumber("+7"), 7);
  assert.equal(parseNumber(".5"), 0.5);
  assert.equal(parseNumber("12 kg"), undefined);
  assert.equal(parseNumber("1,23,45"), undefined);
  assert.equal(parseNumber("12,34,5678"), undefined);
  assert.equal(parseNumber("abc"), undefined);
  assert.equal(parseNumber("1e5"), undefined);
});

test("percent: optional % sign", () => {
  assert.equal(parsePercent("18%"), 18);
  assert.equal(parsePercent("18"), 18);
  assert.equal(parsePercent("% 5.5"), 5.5);
  assert.equal(parsePercent("x%"), undefined);
});

test("dates: day first, ISO, month names from Intl, real calendar only, 2-digit years", () => {
  assert.equal(parseDate("05/04/2026"), "2026-04-05");
  assert.equal(parseDate("5-4-2026"), "2026-04-05");
  assert.equal(parseDate("05.04.26"), "2026-04-05");
  assert.equal(parseDate("2026-04-05"), "2026-04-05");
  assert.equal(parseDate("5 Apr 2026"), "2026-04-05");
  assert.equal(parseDate("05-December-2026"), "2026-12-05");
  assert.equal(parseDate("5 Sept 2026"), "2026-09-05");
  assert.equal(parseDate("01/01/70"), "1970-01-01");
  assert.equal(parseDate("31/02/2026"), undefined);
  assert.equal(parseDate("29/02/2024"), "2024-02-29");
  assert.equal(parseDate("29/02/2026"), undefined);
  assert.equal(parseDate("13/13/2026"), undefined);
  assert.equal(parseDate("5 Foo 2026"), undefined);
  assert.equal(parseDate("tomorrow"), undefined);
});

test("validateRows: types, empty rows dropped, duplicates kept and flagged, bad cells keep raw text", () => {
  const raw = [
    ["INV-1", "05/04/2026", "1,000.50", "18%", "Acme"],
    ["", "", "", "", ""],
    ["INV-2", "31/02/2026", "abc", "x", "Beta"],
    ["INV-1", "05/04/2026", "1,000.50", "18%", "Acme"],
    ["INV 3", "", "(10)", "5", ""],
    ["INV-4", "01/01/2026"],
  ];
  const v = validateRows(COLS, raw);
  assert.equal(v.rows.length, 5);
  assert.deepEqual(v.rows[0], ["INV-1", "2026-04-05", 1000.5, 18, "Acme"]);
  assert.deepEqual(v.rows[1], ["INV-2", "31/02/2026", "abc", "x", "Beta"]);
  assert.deepEqual(v.rows[3], ["INV 3", null, -10, 5, null]);
  assert.deepEqual(v.summary, { rows: 5, empty_rows: 1, duplicate_rows: 1, bad_cells: 4 });
  const kinds = v.problems.map((p) => `${p.kind}:${p.row ?? ""}:${p.col ?? ""}:${p.count ?? ""}`);
  assert.deepEqual(kinds, [
    "empty_row:::1", "bad_date:2:date:", "bad_number:2:amount:", "bad_percent:2:gst:", "duplicate_row:3::",
    "bad_id:4:inv:", "empty_cell:4:date:", "empty_cell:5:amount:", "empty_cell:5:gst:",
  ]);
});

test("validateRows: cut, missing and no_rows are problems", () => {
  const v = validateRows(COLS, [["", "", "", "", ""]], { cut: true, missing: ["Gross"] });
  assert.deepEqual(v.problems.map((p) => p.kind).sort(), ["cut", "empty_row", "missing_column", "no_rows"]);
  assert.equal(v.problems.find((p) => p.kind === "missing_column")!.col, "Gross");
});

test("problems never contain a cell value", () => {
  const secret = "SECRET-9876";
  const v = validateRows([col("a", "number"), col("b", "date")], [[secret, secret], [secret, secret]]);
  const text = JSON.stringify(v.problems) + problemLines(v.problems).join("|");
  assert.ok(!text.includes(secret));
  for (const p of v.problems) assert.deepEqual(Object.keys(p).filter((k) => !["kind", "row", "col", "count"].includes(k)), []);
});

test("problem list is capped at 200 and the rest is counted", () => {
  const raw = Array.from({ length: 300 }, (_, i) => [`x${i}`]);
  const v = validateRows([col("n", "number")], raw);
  assert.equal(v.problems.length, MAX_PROBLEMS);
  assert.equal(v.problems_more, 100);
  assert.equal(v.summary.bad_cells, 300);
  assert.equal(problemLines(v.problems, 8, v.problems_more).at(-1)!.startsWith("and "), true);
});

test("problemLines: plain short English", () => {
  const lines = problemLines([
    { kind: "empty_row", count: 3 }, { kind: "duplicate_row", row: 7 }, { kind: "bad_number", row: 12, col: "amount" },
  ]);
  assert.deepEqual(lines, ["3 empty rows removed", "Row 7 is the same as an earlier row", "Row 12, amount: not a number"]);
  assert.deepEqual(problemLines([{ kind: "empty_row", count: 1 }]), ["1 empty row removed"]);
  const many = problemLines(Array.from({ length: 5 }, (_, i) => ({ kind: "bad_date" as const, row: i + 1, col: "d" })));
  assert.deepEqual(many, ["d: 5 cells are not a date (first: row 1)"]);
  const lim = problemLines(Array.from({ length: 12 }, (_, i) => ({ kind: "bad_date" as const, row: i + 1, col: `c${i}` })), 3);
  assert.equal(lim.length, 4);
  assert.equal(lim[3], "and 9 more problems");
});

const DATE_COL = [col("d", "date")];
const dates = (...c: string[]) => c.map((x) => [x]);

test("M11 date order is decided per column: a day above 12 means day-first", () => {
  const v = validateRows(DATE_COL, dates("13/02/2026", "03/04/2026"));
  assert.deepEqual(v.rows.map((r) => r[0]), ["2026-02-13", "2026-04-03"]);
  assert.ok(!v.problems.some((p) => p.kind === "ambiguous_date" || p.kind === "bad_date"));
});

test("M11 a second part above 12 means month-first for the whole column", () => {
  const v = validateRows(DATE_COL, dates("02/13/2026", "03/04/2026"));
  assert.deepEqual(v.rows.map((r) => r[0]), ["2026-02-13", "2026-03-04"]);
});

test("M11 both orders in one column: the minority cells are bad_date", () => {
  const v = validateRows(DATE_COL, dates("13/02/2026", "14/02/2026", "02/13/2026", "03/04/2026"));
  assert.deepEqual(v.problems.filter((p) => p.kind === "bad_date").map((p) => p.row), [3]);
  assert.equal(v.rows[2]![0], "02/13/2026");
  assert.equal(v.rows[3]![0], "2026-04-03");
});

test("M11 all ambiguous: day-first, one ambiguous_date problem with plain words", () => {
  const v = validateRows(DATE_COL, dates("03/04/2026", "05/06/2026"));
  assert.deepEqual(v.rows.map((r) => r[0]), ["2026-04-03", "2026-06-05"]);
  assert.deepEqual(v.problems.filter((p) => p.kind === "ambiguous_date"), [{ kind: "ambiguous_date", col: "d" }]);
  assert.deepEqual(problemLines(v.problems), ["Dates in d could be day-first or month-first; read as day-first."]);
  assert.equal(dateOrderOf(["05/05/2026"]).ambiguous, false); // same parts: not ambiguous
});

test("M11 a trailing time part is ignored", () => {
  assert.equal(parseDate("05/04/2026 10:30"), "2026-04-05");
  assert.equal(parseDate("05/04/2026 10:30:15 PM"), "2026-04-05");
  assert.equal(parseDate("2026-04-05T10:30:00Z"), "2026-04-05");
  assert.equal(parseDate("5 Apr 2026 09:00"), "2026-04-05");
  assert.equal(parseDate("05/04/2026", "mdy"), "2026-05-04");
});

test("H5 a stop other than end or limit is one partial problem; plain line, no values", () => {
  for (const stop of ["end", "limit"]) assert.ok(!validateRows(COLS, [], { stop }).problems.some((p) => p.kind === "partial"));
  for (const stop of ["next_failed", "repeat", "max_pages"]) {
    const v = validateRows([col("a", "text")], [["x"]], { stop });
    assert.deepEqual(v.problems, [{ kind: "partial" }]);
    assert.deepEqual(problemLines(v.problems), ["Only part of the table was read: later pages are missing."]);
  }
  assert.deepEqual(validateRows([col("a", "text")], [["x"]]).problems, []);
});

test("W6: late start adds a problem with its own plain line", async () => {
  const { problemLines: lines } = await import("./validate");
  const v = validateRows([{ header: "A", field: "a", type: "text" }], [["x"]], { stop: "end", late: true });
  assert.deepEqual(v.problems.map((p) => p.kind), ["late_start"]);
  assert.deepEqual(lines(v.problems), ["The first pages could not be read again after the connection dropped; this file starts later."]);
  assert.deepEqual(validateRows([{ header: "A", field: "a", type: "text" }], [["x"]], { stop: "end" }).problems, []);
});

// Live run 13 (weather-hyderabad): a reading with a degree unit in a number column keeps its unit (the answer says "77°").
test("validateRows: a degree reading in a number column is kept as shown, with no problem", () => {
  const v = validateRows([{ header: "Reading shown alone (°)", field: "temperature", type: "number" }], [["77°"], ["-3 °C"]]);
  assert.deepEqual(v.rows, [["77°"], ["-3 °C"]]);
  assert.equal(v.summary.bad_cells, 0);
  assert.deepEqual(validateRows([{ header: "x", field: "x", type: "number" }], [["77 apples"]]).summary.bad_cells, 1, "other words are still not a number");
});
