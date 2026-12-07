// CORE3-A2 (plan row 3): the retry ladder's decisions.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SnapEl, Snapshot } from "@orchesh/snapshot";
import { ladderKey, nextClickRung, nextStuckRung, searchBox, startsWithOnlyRows, type LadderState } from "./ladder";

const snap = (els: Omit<SnapEl, "id">[]): Snapshot => ({ page_sig: "aaaa", url_path: "/", els: els.map((e, id) => ({ id, ...e })), text_hashes: [] });
const PAGE = snap([
  { role: "textbox", label: "Search", search: true, state: "filled" },
  { role: "button", label: "Search", search: true },
  { role: "button", label: "Search" },
]);
const fresh = (): LadderState => ({ key: ladderKey("aaaa", { role: "button", label: "Search" }), used: [], tried: [1], kind: "click" });

test("the first rung after a failed search click is the Enter way: type the same value again", () => {
  const r = nextClickRung({ snap: PAGE, state: fresh(), failed: { id: 1, role: "button", label: "Search", search: true }, searchValue: "session.search_query", note: "n" });
  assert.deepEqual(r.do === "act" && [r.rung, r.act.op, r.act.target_id, r.act.value], ["other_way", "TYPE", 0, "session.search_query"]);
});

test("then the same role and label elsewhere, then the model, then the human", () => {
  const st = fresh();
  st.used.push("other_way");
  const el = nextClickRung({ snap: PAGE, state: st, failed: { id: 1, role: "button", label: "Search", search: true }, note: "n" });
  assert.deepEqual(el.do === "act" && [el.rung, el.act.op, el.act.target_id], ["elsewhere", "CLICK", 2]);
  st.tried.push(2);
  st.used.push("elsewhere");
  assert.equal(nextClickRung({ snap: PAGE, state: st, failed: { id: 1, role: "button", label: "Search" }, note: "n" }).do, "reask");
  st.used.push("reask");
  assert.equal(nextClickRung({ snap: PAGE, state: st, failed: { id: 1, role: "button", label: "Search" }, note: "n" }).do, "human");
});

test("a click that is not a search has no Enter way", () => {
  const r = nextClickRung({ snap: PAGE, state: fresh(), failed: { id: 2, role: "button", label: "Search" }, searchValue: "session.q", note: "n" });
  assert.ok(r.do !== "act" || r.rung === "elsewhere");
});

test("the search box is the one search text field; a secret field is never it", () => {
  assert.equal(searchBox(PAGE)?.id, 0);
  assert.equal(searchBox(snap([{ role: "textbox", label: "Search", search: true, secret: true }])), undefined);
});

test("STUCK gets one look and one re-ask, then the human", () => {
  assert.equal(nextStuckRung(undefined), "look_and_reask");
  assert.equal(nextStuckRung({ key: "k", kind: "stuck", used: ["look"], tried: [] }), "human");
});

test("rows tagged only [starts with session.x] are counted; an exact [session.x] row is not one of them", () => {
  const masked = snap([
    { role: "button", label: "[starts with session.contact]esh" },
    { role: "button", label: "[starts with session.contact]ya" },
    { role: "button", label: "[session.contact]" },
    { role: "button", label: "Ravi" },
  ]);
  assert.equal(startsWithOnlyRows(masked), 2);
  assert.equal(startsWithOnlyRows(snap([{ role: "link", label: "[starts with session.q] (official video)" }, { role: "link", label: "[starts with session.q] lyrics" }])), 0, "a list of videos is picked by place");
  assert.equal(startsWithOnlyRows(snap([{ role: "button", label: "[starts with session.contact]esh" }, { role: "button", label: "Ravi" }])), 1);
});
