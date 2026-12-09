import assert from "node:assert/strict";
import { test } from "node:test";
import { checkMap, mapRows, mapVars, safeHeaders } from "./map.ts";

const items = [{ name: "session.gstin", label: "GSTIN" }, { name: "session.client_name", label: "Client name" }];
const none = () => false;

test("safeHeaders keeps normal headers", () => {
  assert.deepEqual(safeHeaders(["GSTIN", "  Client   name ", "Period 2024"], [["x", "y", "z"]], none), ["GSTIN", "Client name", "Period 2024"]);
});

test("safeHeaders masks risky headers", () => {
  const h = ["", "ABCDE1234F", "ravi@example.com", "9876543210", "Ravi Kumar", "Secret", "Fine"];
  const out = safeHeaders(h, [["a", "b", "c", "d", "ravi kumar", "e", "f"]], (s) => s === "Secret");
  assert.deepEqual(out, ["Column 1", "Column 2", "Column 3", "Column 4", "Column 5", "Column 6", "Fine"]);
});

test("safeHeaders clips to 60 chars", () => {
  assert.equal(safeHeaders(["a".repeat(100)], [], none)[0]!.length, 60);
});

test("checkMap accepts a good answer, sorted by column", () => {
  const r = checkMap({ pairs: [{ column: "c2", value: "session.client_name" }, { column: "c1", value: "session.gstin" }] }, 2, items);
  assert.deepEqual(r, { ok: true, map: [{ column: 0, name: "session.gstin" }, { column: 1, name: "session.client_name" }] });
});

test("checkMap refuses each bad answer", () => {
  const bad = [
    null, {}, { pairs: [] }, { pairs: "x" }, { pairs: [{ column: "c1" }] },
    { pairs: [{ column: "c1", value: "session.gstin", extra: 1 }] },
    { pairs: [{ column: "c3", value: "session.gstin" }] },
    { pairs: [{ column: "c0", value: "session.gstin" }] },
    { pairs: [{ column: "x1", value: "session.gstin" }] },
    { pairs: [{ column: "c1", value: "session.other" }] },
    { pairs: [{ column: "c1", value: "session.gstin" }, { column: "c2", value: "session.gstin" }] },
    { pairs: [{ column: "c1", value: "session.gstin" }, { column: "c1", value: "session.client_name" }] },
  ];
  for (const b of bad) assert.equal(checkMap(b, 2, items).ok, false, JSON.stringify(b));
});

test("mapRows gives header and label in column order", () => {
  const rows = mapRows([{ column: 1, name: "session.client_name" }, { column: 0, name: "session.gstin" }], ["GST no", "Name"], items);
  assert.deepEqual(rows, [{ header: "GST no", label: "GSTIN" }, { header: "Name", label: "Client name" }]);
});

test("mapVars holds headers and names, never a cell", () => {
  const cell = "27AAAPL1234C1Z5";
  const headers = safeHeaders(["GST no", cell], [[cell, "x"]], none);
  const v = mapVars(headers, items);
  const all = `${v.columns}\n${v.values}`;
  assert.ok(all.includes('c1 = "GST no"') && all.includes('session.gstin = "GSTIN"'));
  assert.ok(!all.includes(cell));
});

// mapColumns needs a real tx (call writes ai_usage): covered by the bench.
