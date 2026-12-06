// SPEC-3 M12.1: the snapshot reach bench on a fixed HTML fixture (jsdom, no simulator server, no browser).
// One control of each kind; the counts of found / missed per kind are fixed by the real @orchesh/snapshot code.
import assert from "node:assert/strict";
import { test } from "node:test";
import { KINDS, reach, reachReport, type ReachKind } from "./reach.ts";

const HTML = `<!doctype html><html><head><style>
  .ptr { cursor: pointer; }
</style></head><body>
  <label>Name <input type="text"></label>
  <button>Save</button>
  <a href="/help">Help</a>
  <input type="hidden" name="token">
  <div contenteditable="true" aria-label="Notes"></div>
  <div role="button" aria-label="Open menu"></div>
  <div tabindex="0">Focus box</div>
  <div role="grid">
    <div role="row"><div role="gridcell" class="ptr cell"><span title="chinnu">chinnu</span></div></div>
  </div>
  <div class="ptr card" id="card"><span>Big offer</span></div>
  <div class="ptr nohandler" id="noclick">no handler</div>
  <div hidden><button>Hidden</button></div>
  <script>
    document.querySelector(".cell").addEventListener("click", () => {});
    document.getElementById("card").addEventListener("click", () => {});
  </script>
</body></html>`;

const by = (rows: ReturnType<typeof reach>, kind: ReachKind) => rows.filter((r) => r.kind === kind).map((r) => r.found);

test("M12.1: each control kind is listed once, hidden and handler-less elements are left out", () => {
  const rows = reach(HTML, "http://localhost:4000/fixture/bench");
  assert.deepEqual(by(rows, "label-wrapped"), [true]);
  assert.deepEqual(by(rows, "native"), [true, true], "button + a[href]; the hidden input is not a control");
  assert.deepEqual(by(rows, "contenteditable"), [true]);
  assert.deepEqual(by(rows, "role-button"), [true]);
  assert.equal(by(rows, "tabindex").length, 1);
  // The gridcell sets cursor:pointer itself and has a click handler: M12.2 makes it a row button (found). The card
  // has no row role, so it stays missed; the div with no handler is not a control at all.
  assert.deepEqual(rows.filter((r) => r.kind === "pointer").map((r) => [r.what, r.found]), [
    ["div[role=gridcell].ptr", true], ["div.ptr", false],
  ]);
  assert.ok(!rows.some((r) => r.what.includes("Hidden")), "rows name markup only");
});

test("M12.1: the report counts per page and per kind and lists the missed controls", () => {
  const rows = reach(HTML, "http://localhost:4000/fixture/bench");
  const md = reachReport([{ page: "/fixture/bench", rows }], "2026-12-06");
  const missed = rows.filter((r) => !r.found).length;
  assert.ok(md.includes(`Total: ${rows.length} controls, ${rows.length - missed} found, ${missed} missed.`));
  for (const k of KINDS) assert.ok(md.includes(`| ${k} |`), k);
  assert.ok(md.includes("| `/fixture/bench` | pointer | `div.ptr` | 1 |"));
  assert.ok(!md.includes("Big offer") && !md.includes("chinnu"), "no page text in the report");
});
