// Tests for where a click lands (F1) and the effect check with its fallback ways (F2), on fake nodes: no browser needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type AimNode, type PageMark, SELF_FOCUS, aimTarget, clickWays, focusedTextBox, mayRetry, pageReacted } from "./click-check.ts";

/** A fake element: attributes, text, children; `fire` bubbles an event type up through the parents, as the DOM does. */
type Fake = AimNode & {
  parentElement: Fake | null;
  kids: Fake[];
  heard: string[];
  onClick?: () => void;
};

function el(tagName: string, attrs: Record<string, string> = {}, kids: Fake[] = [], text = ""): Fake {
  const n: Fake = {
    tagName,
    parentElement: null,
    kids,
    heard: [],
    getAttribute: (a) => attrs[a] ?? null,
    contains(o) {
      for (let p = o as Fake | null; p; p = p.parentElement) if (p === n) return true;
      return false;
    },
    get textContent() { return text + kids.map((k) => k.textContent ?? "").join(""); },
  };
  for (const k of kids) k.parentElement = n;
  return n;
}

/** Synthetic events bubble UP only: from the target through its parents. */
function fire(target: Fake, type: string): void {
  for (let n: Fake | null = target; n; n = n.parentElement) {
    n.heard.push(type);
    if (type === "click") n.onClick?.();
  }
}

// ── F1: where the click goes ───────────────────────────────────────────────────────────────────────────────

/** WhatsApp-like chat row: outer row > inner [role][tabindex] div (has the handler) > name span (at the centre). */
function chatRow() {
  const name = el("SPAN", {}, [], "chinnu");
  const inner = el("DIV", { role: "gridcell", tabindex: "-1" }, [name]);
  const row = el("DIV", { role: "row", tabindex: "-1", "aria-selected": "false" }, [inner]);
  let opened = 0;
  inner.onClick = () => { opened += 1; };
  return { row, inner, name, opened: () => opened };
}

test("a chat row whose handler sits on an inner [role][tabindex] div: the click goes to the point, the handler runs", () => {
  const { row, name, opened } = chatRow();
  const { target, usedHit } = aimTarget(row, name);
  assert.equal(target, name);
  assert.equal(usedHit, true);
  fire(target as Fake, "click");
  assert.equal(opened(), 1, "the inner handler ran");
});

test("the old aim (the outer row) never reaches the inner handler: why F1 is needed", () => {
  const { row, opened } = chatRow();
  fire(row, "click");
  assert.equal(opened(), 0);
});

test("a link card with a button inside: the card still gets the click (the step means the card, not the button)", () => {
  const icon = el("SPAN", {}, [], "x");
  const button = el("BUTTON", { "aria-label": "Remove" }, [icon]);
  const card = el("A", { href: "/item/1" }, [el("SPAN", {}, [], "Blue shirt"), button]);
  assert.deepEqual(aimTarget(card, icon), { target: card, usedHit: false });
  assert.deepEqual(aimTarget(card, button), { target: card, usedHit: false });
});

test("any native control at the point inside the element keeps the element: link, input, select, textarea", () => {
  for (const tag of ["INPUT", "SELECT", "TEXTAREA"]) {
    const inner = el(tag);
    const box = el("DIV", { role: "row", tabindex: "0" }, [inner]);
    assert.equal(aimTarget(box, inner).target, box, tag);
  }
  const link = el("A", { href: "/x" }, [], "more");
  const row = el("DIV", { role: "row" }, [link]);
  assert.equal(aimTarget(row, link).target, row);
  // An <a> with no href is not a control: the point gets the click.
  const bare = el("A", {}, [], "text");
  assert.equal(aimTarget(el("DIV", {}, [bare]), bare).target, bare);
});

test("a role control with its own different name keeps the element; one with the same name or no name does not", () => {
  const menu = el("DIV", { role: "button", "aria-label": "Chat options" });
  const row = el("DIV", { role: "listitem", "aria-label": "chinnu" }, [menu]);
  assert.equal(aimTarget(row, menu).target, row, "a different named control: the step means the row");
  const same = el("DIV", { role: "button", "aria-label": "chinnu" });
  const row2 = el("DIV", { role: "listitem", "aria-label": "chinnu" }, [same]);
  assert.equal(aimTarget(row2, same).target, same, "same name: it is the row's own clickable part");
  const unnamed = el("DIV", { role: "button", tabindex: "0" });
  assert.equal(aimTarget(el("DIV", { role: "row" }, [unnamed]), unnamed).target, unnamed, "no own name");
  const cell = el("DIV", { role: "gridcell", title: "Last message" });
  assert.equal(aimTarget(el("DIV", { role: "row" }, [cell]), cell).target, cell, "gridcell is not a control role");
});

test("the element itself when nothing is at the point, the point is the element, or the point is outside it", () => {
  const row = el("DIV", { role: "row" });
  assert.deepEqual(aimTarget(row, null), { target: row, usedHit: false });
  assert.deepEqual(aimTarget(row, row), { target: row, usedHit: false });
  const label = el("LABEL", {}, [], "I agree");
  assert.deepEqual(aimTarget(row, label), { target: row, usedHit: false });
});

// ── F2: did the page react ─────────────────────────────────────────────────────────────────────────────────

const mark = (m: Partial<PageMark> = {}): PageMark =>
  ({ href: "https://web.whatsapp.com/", focus: 3, controls: 90, states: "5:true", editables: 1, nodes: 900, text: 4000, busy: 0, ...m });

test("the same page twice: no reaction", () => {
  assert.equal(pageReacted(mark(), mark()), false);
});

test("each part of the mark alone counts as a reaction", () => {
  const changes: Partial<PageMark>[] = [
    { href: "https://web.whatsapp.com/#chat" }, { focus: 9 }, { controls: 95 }, { states: "7:true" }, { editables: 2 },
    { nodes: 950 }, { text: 4100 }, { busy: 1 },
  ];
  for (const c of changes) assert.equal(pageReacted(mark(), mark(c)), true, JSON.stringify(c));
});

test("focus that moved to the clicked element itself is our own doing, not the page's reaction", () => {
  assert.equal(pageReacted(mark({ focus: 3 }), mark({ focus: SELF_FOCUS })), false);
  assert.equal(pageReacted(mark({ focus: SELF_FOCUS }), mark({ focus: 12 })), true, "the page moved focus on (the message box)");
});

// ── F2: the ways, in order ─────────────────────────────────────────────────────────────────────────────────

test("ways in order: the pointer click, the other target, Enter, then Space for a button or checkbox, then stop", () => {
  assert.deepEqual(clickWays({ retry: true, otherTarget: true, space: true }), ["pointer", "other_target", "enter_key", "space_key"]);
  assert.deepEqual(clickWays({ retry: true, otherTarget: true, space: false }), ["pointer", "other_target", "enter_key"]);
  assert.deepEqual(clickWays({ retry: true, otherTarget: false, space: false }), ["pointer", "enter_key"]);
});

test("no retry: the pointer click only (a send or submit control, a message box)", () => {
  assert.deepEqual(clickWays({ retry: false, otherTarget: true, space: true }), ["pointer"]);
});

const ctl = (c: Partial<Parameters<typeof mayRetry>[0]> = {}) =>
  ({ tag: "DIV", type: null, role: "row", name: "chinnu", inForm: false, editable: false, guarded: false, ...c });

test("a chat row may be clicked again and get Enter", () => {
  assert.equal(mayRetry(ctl()), true);
});

test("never a second press on a send or submit control (D-108), or in a message box", () => {
  assert.equal(mayRetry(ctl({ role: "button", name: "Send" })), false);
  assert.equal(mayRetry(ctl({ tag: "SPAN", role: "", name: "send message" })), false);
  assert.equal(mayRetry(ctl({ tag: "BUTTON", role: "", name: "Submit form" })), false);
  assert.equal(mayRetry(ctl({ tag: "BUTTON", type: "submit", role: "", name: "Next", inForm: true })), false);
  assert.equal(mayRetry(ctl({ tag: "INPUT", type: "submit", role: "", name: "Go" })), false);
  assert.equal(mayRetry(ctl({ tag: "INPUT", type: "image", role: "", name: "" })), false);
  assert.equal(mayRetry(ctl({ editable: true })), false, "inside or around a message box");
  // Review 6 Dec: a native button is never pressed a second time ("Add item" twice); its handler got the first click.
  assert.equal(mayRetry(ctl({ tag: "BUTTON", type: "submit", role: "", name: "More", inForm: false })), false);
  assert.equal(mayRetry(ctl({ name: "Sender details" })), true, "a word that only starts with send");
});

test("review 6 Dec: no Enter / second press inside a form or dialog, or on a native control (R4)", () => {
  assert.equal(mayRetry(ctl({ guarded: true })), false, "row inside a form or dialog: Enter could submit or confirm");
  assert.equal(mayRetry(ctl({ tag: "A", role: "link", name: "Next" })), false);
  assert.equal(mayRetry(ctl({ tag: "button", role: "button", name: "Add item" })), false);
  assert.equal(mayRetry(ctl({ tag: "LI", role: "option", name: "chinnu" })), true, "a div-like row still gets the other ways");
});

test("9 Dec: a click on a text box that already has focus counts as focused, never as no effect", () => {
  const mark: PageMark = { href: "u", focus: SELF_FOCUS, controls: 3, states: "", editables: 1, nodes: 9, text: 5, busy: 0 };
  assert.equal(focusedTextBox(mark, true), true);
  assert.equal(focusedTextBox(mark, false), false, "focus on a button is not a text box");
  assert.equal(focusedTextBox({ ...mark, focus: 7 }, true), false, "focus on another element");
  assert.equal(focusedTextBox({ ...mark, focus: 0 }, true), false, "no focus");
});
