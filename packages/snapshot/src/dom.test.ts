// Tests for the DOM adapter's label fallbacks (DECISIONS_LOG D-109), on fake DomLike nodes: no browser needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { snapshot, textHash, toBudgetTable, toTable } from "./core.ts";
import { dirOfRects, fromDom, bubbleBox, type DomLike } from "./dom.ts";
import { scanGates } from "./gates.ts";
import { zTraceEvent } from "@orchesh/shared";

const txt = (s: string): DomLike => ({ nodeType: 3, nodeValue: s, textContent: s, childNodes: [] });

function el(tag: string, attrs: Record<string, string> = {}, kids: DomLike[] = []): DomLike {
  let prev: DomLike | null = null;
  for (const k of kids) {
    if (k.nodeType !== 1) continue;
    k.previousElementSibling = prev;
    prev = k;
  }
  return { nodeType: 1, nodeValue: null, textContent: null, tagName: tag.toUpperCase(), childNodes: kids, getAttribute: (a) => attrs[a] ?? null };
}

test("icon-only button takes the name of its inner icon", () => {
  const node = fromDom(el("button", {}, [el("img", { alt: "Compose" })]));
  assert.equal(node.label, "Compose");
  assert.equal(node.iconName, true);
});

test("button with its own text gets no icon name", () => {
  const node = fromDom(el("button", {}, [txt("Send"), el("img", { alt: "arrow" })]));
  assert.equal(node.label, undefined);
  assert.equal(node.iconName, undefined);
});

test("text field with no label takes the short text of the element before it", () => {
  const row = fromDom(el("div", {}, [el("span", {}, [txt("Subject")]), el("input", { type: "text" })]));
  assert.equal(row.children[1]?.label, "Subject");
});

test("a field's own label wins over the sibling text", () => {
  const row = fromDom(el("div", {}, [el("span", {}, [txt("Subject")]), el("input", { "aria-label": "Topic" })]));
  assert.equal(row.children[1]?.label, "Topic");
});

test("sibling label never carries a nested field's value (R2/R3)", () => {
  const typed = el("textarea", {}, [txt("ABCDE1234F")]);
  const row = fromDom(el("div", {}, [el("span", {}, [txt("To"), typed]), el("input", {})]));
  assert.equal(row.children[1]?.label, "To");
});

test("a field is not a label for the next field", () => {
  const row = fromDom(el("div", {}, [el("input", {}), el("input", {})]));
  assert.equal(row.children[1]?.label, undefined);
});

// ── Container-label rule (loop 1.3, flowprint labels.js:85-91) ─────────────
/** Wires a fake form-field container: `fields` sit inside `box` (each under its own wrapper), `lab` is its label element. */
function group(lab: DomLike, fields: DomLike[]): DomLike {
  const wraps = fields.map((f) => {
    const w = el("div", {}, [f]);
    w.closest = () => box;
    f.parentElement = w;
    f.closest = () => f; // an input with class "form-control" matches the container list by itself
    return w;
  });
  const box: DomLike = el("div", { class: "form-group" }, [lab, ...wraps]);
  box.querySelector = () => lab;
  box.querySelectorAll = () => fields;
  return box;
}
const fieldOf = (box: DomLike, i = 0) => fromDom(box).children[i + 1]?.children[0];

test("text field with no label takes the label of its form-field container", () => {
  const box = group(el("span", { class: "label" }, [txt("PAN *")]), [el("input", { class: "form-control" })]);
  assert.equal(fieldOf(box)?.label, "PAN");
});

test("no container label when the container holds two fields", () => {
  const box = group(el("span", { class: "label" }, [txt("Address")]), [el("input", {}), el("input", {})]);
  assert.equal(fieldOf(box, 0)?.label, undefined);
  assert.equal(fieldOf(box, 1)?.label, undefined);
});

test("the sibling label still wins over the container label", () => {
  const input = el("input", {});
  const box = group(el("span", { class: "label" }, [txt("Other")]), [input]);
  const wrap = box.childNodes[1]!;
  (wrap.childNodes as DomLike[]).unshift(el("span", {}, [txt("Subject")]));
  input.previousElementSibling = wrap.childNodes[0]!;
  assert.equal(fromDom(box).children[1]?.children[1]?.label, "Subject");
});

test("container label never carries a nested field's value (R2/R3)", () => {
  const lab = el("label", {}, [txt("Name"), el("textarea", {}, [txt("ABCDE1234F")])]);
  const box = group(lab, [el("input", {})]);
  assert.equal(fieldOf(box)?.label, "Name");
});

test("a button gets no container label", () => {
  const box = group(el("span", { class: "label" }, [txt("PAN")]), [el("button", {})]);
  assert.equal(fieldOf(box)?.label, undefined);
});

// ── Stable key for a control with no label (loop 3.2, specs/SPEC-1-flowprint.md milestone 3) ─────────────
test("a control with no label of its own gets the first stable of data-testid, id, name", () => {
  assert.equal(fromDom(el("button", { "data-testid": "submitBtn", id: "b1" })).key, "submitBtn");
  assert.equal(fromDom(el("button", { id: "mat-button-3", name: "pan-field" })).key, "pan-field");
  assert.equal(fromDom(el("button", { id: ":r1:", name: "3f2b9c1e-7a4d-4e2b-9c1f-0a2b3c4d5e6f" })).key, undefined);
});

test("a control with a label of its own gets no key", () => {
  assert.equal(fromDom(el("input", { "aria-label": "PAN", id: "pan-field" })).key, undefined);
  assert.equal(fromDom(el("button", { id: "compose" }, [el("img", { alt: "Compose" })])).key, undefined);
});

// ── Clickable list / grid rows (bug of 6 Dec 2026, WhatsApp "message hi to chinnu") ─────────────
// WhatsApp Web's chat list and search results: listitem > row (tabindex, aria-selected) > gridcells, the chat name in
// a span[title]. With no control role the row was only page text (shape-only, not in the explorer's table), so the
// AI could not click the chat it had searched for.
const chatRow = (name: string, preview: string, rowAttrs: Record<string, string> = { tabindex: "-1", "aria-selected": "false", role: "row" }, extra: DomLike[] = []) =>
  el("div", { role: "listitem" }, [
    el("div", rowAttrs, [
      el("div", { role: "gridcell", "aria-colindex": "1" }, [el("img", { alt: "" })]),
      el("div", { role: "gridcell", "aria-colindex": "2" }, [
        el("div", {}, [el("div", {}, [el("span", { dir: "auto", title: name }, [txt(name)])])]),
        el("div", {}, [el("span", { title: preview }, [txt(preview)])]),
        el("div", {}, [txt("10:42")]),
        ...extra,
      ]),
    ]),
  ]);
const page = (...rows: DomLike[]) => fromDom(el("body", {}, [el("div", { "aria-label": "Search results.", role: "grid" }, rows)]));

test("a focusable chat row is one button named by its title, not by the message preview", () => {
  const { snapshot: s } = snapshot(page(chatRow("chinnu", "see you"), chatRow("Chinna bottles", "ok")), { url: "https://web.whatsapp.com/" });
  const buttons = s.els.filter((e) => e.role === "button");
  assert.deepEqual(buttons.map((b) => b.label), ["chinnu", "Chinna bottles"]);
  assert.ok(!s.els.some((e) => e.label === "see you" || e.label === "ok"), "the preview is not a label");
});

test("a row that is not focusable stays page text", () => {
  const { snapshot: s } = snapshot(page(chatRow("chinnu", "see you", { role: "row" })), { url: "https://web.whatsapp.com/" });
  assert.equal(s.els.filter((e) => e.role === "button").length, 0);
});

test("a row that holds its own control is not a button: the control inside is kept", () => {
  const inner = el("button", { "aria-label": "Pin chat" });
  const { snapshot: s } = snapshot(page(chatRow("chinnu", "see you", undefined, [inner])), { url: "https://web.whatsapp.com/" });
  assert.deepEqual(s.els.filter((e) => e.role === "button").map((b) => b.label), ["Pin chat"]);
});

// ── Pointer rows (SPEC-3 M12.2, D-reach1) ─────────────
// The WhatsApp chat cell holds the click handler and sets cursor:pointer itself; the row around it may not be focusable.
// `isPointer` (computed style in the extension) marks it; only row / gridcell / listitem roles count, named by markup.
const pointerPage = (pointers: Set<DomLike>, ...rows: DomLike[]) =>
  fromDom(el("body", {}, [el("div", { role: "grid" }, rows)]), undefined, (n) => pointers.has(n));

test("M12.2: a gridcell that sets cursor:pointer itself is one button named by its markup title, not its text", () => {
  const row = chatRow("chinnu", "see you", { role: "row" });
  const cell = row.childNodes[0]!.childNodes[1]!; // listitem > row > gridcell 2 (the chat name cell)
  const { snapshot: s } = snapshot(pointerPage(new Set([cell]), row), { url: "https://web.whatsapp.com/" });
  const buttons = s.els.filter((e) => e.role === "button");
  assert.deepEqual(buttons.map((b) => [b.label, b.row]), [["chinnu", true]]);
  assert.ok(!s.els.some((e) => e.label === "see you"), "the preview text is not a label");
});

test("M12.2: without the pointer hook the same row stays page text (old behaviour)", () => {
  const { snapshot: s } = snapshot(pointerPage(new Set(), chatRow("chinnu", "see you", { role: "row" })), { url: "https://web.whatsapp.com/" });
  assert.equal(s.els.filter((e) => e.role === "button").length, 0);
});

test("M12.2: a pointer element with no row role, or a pointer cell with no markup name, is not a button", () => {
  const card = el("div", { class: "card" }, [el("span", { title: "Offer" }, [txt("Big offer")])]);
  const bare = el("div", { role: "gridcell" }, [txt("Ravi Kumar")]);
  const { snapshot: s } = snapshot(pointerPage(new Set([card, bare]), card, bare), { url: "https://example.in/" });
  assert.equal(s.els.filter((e) => e.role === "button").length, 0);
  assert.ok(!s.els.some((e) => e.label === "Ravi Kumar" && e.role === "button"), "cell text never names a button");
});

test("M12.2: a pointer input is never taken as a row (value tags keep their own rules)", () => {
  const box = el("input", { type: "text", role: "gridcell", title: "Name", value: "Ravi Kumar" });
  const { snapshot: s } = snapshot(pointerPage(new Set([box]), box), { url: "https://example.in/" });
  assert.ok(!s.els.some((e) => e.row), "no row marker on an input");
  assert.ok(!JSON.stringify(s).includes("Ravi Kumar"), "the value is not in the snapshot");
});

// ── Row buttons only guard (R2 review fix, 6 Dec 2026) ─────────────
// A chat row is named by the chat's title. Chat names are user content: "Amazon Pay" or "Login help" in the chat list
// opened a PAYMENT / LOGIN gate, every button on the page became the user's turn, and the WhatsApp flow stalled.
const chatList = (...extra: DomLike[]) => fromDom(el("body", {}, [
  el("input", { type: "text", "aria-label": "User name" }),
  el("button", { "aria-label": "New chat" }),
  ...extra,
  el("div", { "aria-label": "Chat list", role: "grid" }, [chatRow("chinnu", "hi"), chatRow("Amazon Pay", "Your payment of Rs 499 is done"), chatRow("Login help", "ok")]),
]));

test("a chat row carries the row marker into the snapshot", () => {
  const { snapshot: s } = snapshot(chatList(), { url: "https://web.whatsapp.com/" });
  const rows = s.els.filter((e) => e.row);
  assert.deepEqual(rows.map((e) => [e.role, e.label]), [["button", "chinnu"], ["button", "Amazon Pay"], ["button", "Login help"]]);
  assert.equal(s.els.find((e) => e.label === "New chat")?.row, undefined);
});

test("chat rows named with gate words open no gate: the page's other buttons stay the AI's", () => {
  const { snapshot: s } = snapshot(chatList(), { url: "https://web.whatsapp.com/" });
  const scan = scanGates(s);
  assert.deepEqual(scan.gates, []);
  const id = (label: string) => s.els.find((e) => e.label === label)!.id;
  assert.equal(scan.controls.get(id("Amazon Pay")), "PAYMENT", "a click on the Amazon Pay row itself is still guarded (R4)");
  assert.equal(scan.controls.has(id("New chat")), false);
  assert.equal(scan.controls.has(id("chinnu")), false);
  assert.equal(scan.controls.has(id("User name")), false);
});

test("a real Pay now button next to the chat rows still opens PAYMENT", () => {
  const { snapshot: s } = snapshot(chatList(el("button", {}, [txt("Pay now")])), { url: "https://web.whatsapp.com/" });
  const scan = scanGates(s);
  const pay = s.els.find((e) => e.label === "Pay now")!;
  assert.deepEqual(scan.gates.map((g) => g.kind), ["PAYMENT"]);
  assert.ok(scan.gates[0]!.elementIds.includes(pay.id));
  assert.equal(scan.controls.get(pay.id), "PAYMENT");
});

// ── Rich-text message box (L3, bug of 6 Dec 2026: WhatsApp "No message input box visible") ─────────────
// WhatsApp Web's composer: a Lexical editor (div contenteditable role=textbox aria-label="Type a message") in a
// <footer>; the Send button (aria-label "Send", or only an inner span[data-icon=send]) appears after text is typed.
const editor = (typed: string) => {
  const box = el("div", { contenteditable: "true", role: "textbox", "aria-label": "Type a message", "data-lexical-editor": "true", "data-tab": "10" },
    [el("p", {}, typed ? [el("span", { "data-lexical-text": "true" }, [txt(typed)])] : [el("br")])]);
  box.isContentEditable = true;
  box.textContent = typed;
  return box;
};
const footer = (typed: string, send: DomLike[] = []) =>
  fromDom(el("body", {}, [el("div", { id: "main" }, [el("footer", {}, [el("div", {}, [editor(typed)]), ...send])])]));

test("a WhatsApp message box is a textbox named by its aria-label", () => {
  const { snapshot: s } = snapshot(footer(""), { url: "https://web.whatsapp.com/" });
  const box = s.els.find((e) => e.role === "textbox");
  assert.equal(box?.label, "Type a message");
  assert.equal(box?.state, "empty");
});

test("text typed into the message box is a value: only 'filled' shows, never the text (R2/R3)", () => {
  const { snapshot: s } = snapshot(footer("hello chinnu 9876543210"), { url: "https://web.whatsapp.com/" });
  const box = s.els.find((e) => e.role === "textbox");
  assert.equal(box?.label, "Type a message");
  assert.equal(box?.state, "filled");
  const all = JSON.stringify(s) + toTable(s) + toBudgetTable(s).text;
  assert.ok(!all.includes("hello") && !all.includes("chinnu") && !all.includes("9876543210"), "the typed text never reaches the AI");
  assert.ok(!s.text_hashes.includes(textHash("hello chinnu 9876543210")), "no hash of the typed text either");
});

test("the Send button that appears after typing is a button named Send", () => {
  const send = el("button", { "aria-label": "Send" }, [el("span", { "data-icon": "send" })]);
  const { snapshot: s } = snapshot(footer("hi", [send]), { url: "https://web.whatsapp.com/" });
  assert.ok(s.els.some((e) => e.role === "button" && e.label === "Send"));
});

test("a send button named only by its inner icon (span[data-icon=send]) is a button named send", () => {
  const send = el("div", { role: "button", tabindex: "0" }, [el("span", { "data-icon": "send" })]);
  const { snapshot: s } = snapshot(footer("hi", [send]), { url: "https://web.whatsapp.com/" });
  assert.ok(s.els.some((e) => e.role === "button" && e.label === "send"), JSON.stringify(s.els));
});

// D-rev35: the side of a list / log item comes from geometry only.
test("dirOfRects: right-aligned is out, left-aligned is in, full width and centered are neither", () => {
  const box = { left: 0, right: 800 };
  assert.equal(dirOfRects({ left: 500, right: 790 }, box), "out");
  assert.equal(dirOfRects({ left: 10, right: 300 }, box), "in");
  assert.equal(dirOfRects({ left: 10, right: 790 }, box), undefined, "full width");
  assert.equal(dirOfRects({ left: 250, right: 550 }, box), undefined, "centered");
  assert.equal(dirOfRects({ left: 350, right: 790 }, box), "out", "right gap much smaller than the left gap");
  assert.equal(dirOfRects({ left: 5, right: 0 }, box), undefined, "no width");
});

test("D-rev36: rtl swaps the sides; a wide bubble at 360px still has a side", () => {
  const box = { left: 0, right: 800 };
  assert.equal(dirOfRects({ left: 10, right: 300 }, box, true), "out", "rtl: own bubbles sit on the left");
  assert.equal(dirOfRects({ left: 500, right: 790 }, box, true), "in", "rtl: incoming sits on the right");
  const narrow = { left: 0, right: 360 };
  assert.equal(dirOfRects({ left: 72, right: 352 }, narrow), "out", "wide own bubble at 360px");
  assert.equal(dirOfRects({ left: 8, right: 288 }, narrow), "in", "wide incoming bubble at 360px");
});

test("D-rev37: the BUBBLE is judged: the highest ancestor still narrower than 90% of the region", () => {
  const region = { left: 0, right: 800 };
  const timestamp = { left: 560, right: 600 }; // inside an incoming bubble: lower
  const bubbleIn = { left: 10, right: 620 };
  const full = { left: 0, right: 800 }; // full-width rows / wrappers
  // A timestamp at the right edge of an incoming bubble: the bubble (left) is judged, never the timestamp.
  assert.equal(dirOfRects(bubbleBox([timestamp, bubbleIn, full, full], region)!, region), "in");
  assert.equal(dirOfRects(timestamp, region), "out", "(judged alone the timestamp would read out)");
  // WhatsApp-like nesting: scroller > div > div[role=application] > row > bubble > text: the wrappers span the region.
  const own = { left: 300, right: 790 };
  assert.deepEqual(bubbleBox([{ left: 320, right: 780 }, own, full, full, full], region), own);
  assert.equal(dirOfRects(bubbleBox([{ left: 320, right: 780 }, own, full, full, full], region)!, region), "out");
  assert.equal(bubbleBox([full, { left: 5, right: 795 }], region), undefined, "spans the region all the way: no side");
});

test("fromDom + snapshot: dir rides on the text element of a log item; an item outside a list gets none", () => {
  const bubble = el("div", {}, [txt("hello there")]);
  const other = el("div", {}, [txt("a heading line")]);
  const root = el("div", {}, [el("div", { role: "log" }, [bubble]), other]);
  const inLog = (n: DomLike) => (n === bubble ? { dir: "out" as const, reg: "log.0.12" } : undefined);
  const { snapshot: s } = snapshot(fromDom(root, undefined, undefined, inLog), { url: "https://x.test/a" });
  const texts = s.els.filter((e) => e.role === "text");
  assert.equal(texts.length, 2);
  assert.deepEqual(texts.map((e) => e.dir), ["out", undefined]);
  assert.deepEqual(texts.map((e) => e.reg), ["log.0.12", undefined], "the region number rides on the item");
  assert.ok(!JSON.stringify(s).includes("hello there"), "value-blind: no text kept");
  const plain = snapshot(fromDom(root), { url: "https://x.test/a" }).snapshot;
  assert.equal(plain.page_sig, s.page_sig, "dir is not in the page signature");
});

// D-rev37: shape.num marks a text of only digits and number marks (a time, a badge, a count); "ok at 5" is not one.
test("snapshot: shape.num is set for number-only text, not for a short message with a digit", () => {
  const els = (t: string) => snapshot(fromDom(el("div", {}, [el("div", {}, [txt(t)])])), { url: "https://x.test/a" }).snapshot.els.filter((e) => e.role === "text");
  assert.equal(els("10:32")[0]?.shape?.num, true);
  assert.equal(els("2 mins")[0]?.shape?.num, undefined);
  assert.equal(els("ok at 5")[0]?.shape?.num, undefined);
  assert.equal(els("ok at 5")[0]?.shape?.digits, true);
});

// CORE3-A2: a search control is read from markup (landmark, type, role), never from a label word.
test("a text box and a button inside a role=search landmark are search controls; one outside is not", () => {
  const input = el("input", { type: "text", "aria-label": "Find" });
  const button = el("button", {}, [txt("Go")]);
  const other = el("input", { type: "text", "aria-label": "Find" });
  const landmark = el("form", { role: "search" }, [input, button]);
  const insideOf = (c: DomLike) => { c.closest = (sel) => (sel === '[role="search"]' ? landmark : null); return c; };
  insideOf(input); insideOf(button);
  const snap = snapshot(fromDom(el("div", {}, [landmark, other])), { url: "https://x.test/" });
  assert.deepEqual(snap.snapshot.els.map((e) => [e.role, e.search === true]), [["textbox", true], ["button", true], ["textbox", false]]);
});

test("input type=search and role=searchbox are search boxes anywhere", () => {
  const snap = snapshot(fromDom(el("div", {}, [el("input", { type: "search", "aria-label": "q" }), el("div", { role: "searchbox", "aria-label": "q2" })])), { url: "https://x.test/" });
  assert.deepEqual(snap.snapshot.els.map((e) => e.search === true), [true, true]);
});

test("CORE3-B5: a search box says whether the shared Enter rule allows Enter in it (input type, form with a password box)", () => {
  const box = (tag: string, type: string, pw: boolean): DomLike => ({
    ...el(tag, { type, role: "searchbox" }), type, form: { querySelector: () => (pw ? {} : null) },
  });
  assert.equal(fromDom(box("input", "text", false)).enter, true);
  assert.equal(fromDom(box("input", "text", true)).enter, false, "a form with a password box");
  assert.equal(fromDom(box("textarea", "textarea", false)).enter, false, "not an input");
  assert.equal(fromDom(el("input", { type: "text" })).enter, undefined, "no search flag: not asked");
});

test("CORE3-B5: a recorded snapshot of a page with a search box (enter flag) passes the strict trace schema (Teach)", () => {
  const box: DomLike = { ...el("input", { type: "search", "aria-label": "Search" }), type: "search", form: { querySelector: () => null } };
  const { snapshot: snap } = snapshot(fromDom(el("main", {}, [box])), { url: "https://x.test/" });
  assert.equal(snap.els.find((e) => e.search)?.enter, true, "the box carries the flag");
  const r = zTraceEvent.safeParse({ type: "NAVIGATE", host: "x.test", page_sig: snap.page_sig, snapshot: { ...snap, text_hashes: [] } });
  assert.equal(r.success, true, r.success ? "" : JSON.stringify(r.error.issues[0]));
});

test("CORE3-B5: a search box's form action becomes a bare same-origin path (no query, id kept as :id, no fragment); another origin gives none; the trace schema takes it", () => {
  const withAction = (action: string): DomLike => ({
    ...el("input", { type: "search", "aria-label": "Search" }), type: "search", form: { querySelector: () => null, getAttribute: (n: string) => (n === "action" ? action : null) },
  });
  const actionOf = (action: string) => {
    const { snapshot: snap } = snapshot(fromDom(el("main", {}, [withAction(action)])), { url: "https://x.test/home" });
    const r = zTraceEvent.safeParse({ type: "NAVIGATE", host: "x.test", page_sig: snap.page_sig, snapshot: { ...snap, text_hashes: [] } });
    assert.equal(r.success, true, r.success ? "" : JSON.stringify(r.error.issues[0]));
    return snap.els.find((e) => e.search)?.action;
  };
  assert.equal(actionOf("/s?k=secretword&ref=1"), "/s", "the query is dropped");
  assert.equal(actionOf("/s/ref=nb_sb_noss_2"), "/s/:id", "an id segment is masked");
  assert.equal(actionOf("/app#/route/12345"), "/app", "the fragment is dropped");
  assert.equal(actionOf("https://evil.test/s"), undefined, "another origin is unknown");
  assert.equal(actionOf("https://x.test/s?q=1#frag"), "/s", "the same origin is kept as a path");
});

test("FAST-LEARN C6: fromDom marks an element the caller's isOff says is outside the viewport; the mark is geometry only", () => {
  const mk = (tag: string, text: string): DomLike => ({ nodeType: 1, nodeValue: null, textContent: text, tagName: tag, childNodes: [{ nodeType: 3, nodeValue: text, textContent: text, childNodes: [] }], getAttribute: () => null });
  const root: DomLike = { nodeType: 1, nodeValue: null, textContent: "", tagName: "BODY", childNodes: [mk("BUTTON", "Near"), mk("BUTTON", "Far")], getAttribute: () => null };
  const tree = fromDom(root, undefined, undefined, undefined, (e) => e.textContent === "Far");
  assert.deepEqual(tree.children.map((c) => c.off === true), [false, true]);
  assert.equal(fromDom(root).children.some((c) => c.off), false, "no isOff: no mark");
});

test("live run 4 (wiki-edit): a read-only textarea and an aria-readonly rich box show as disabled; a read-only input (a date picker) does not", () => {
  const ta = { ...el("textarea", { name: "wpTextbox1", "aria-label": "Edit box" }), readOnly: true, value: "{{sandbox}}" };
  const rich = { ...el("div", { contenteditable: "true", "aria-readonly": "true", "aria-label": "Message" }), isContentEditable: true };
  const date = { ...el("input", { type: "text", "aria-label": "Date" }), readOnly: true, value: "" };
  const open = { ...el("textarea", { "aria-label": "Notes" }), value: "" };
  const s = snapshot(fromDom(el("form", {}, [ta, rich, date, open])), { url: "https://x.test/w/index.php" }).snapshot;
  const state = (label: string) => s.els.find((e) => e.label === label)?.state;
  assert.equal(state("Edit box"), "disabled");
  assert.equal(state("Message"), "disabled");
  assert.equal(state("Date"), "empty");
  assert.equal(state("Notes"), "empty");
  assert.ok(!JSON.stringify(s).includes("sandbox"), "the box's text is never in the snapshot");
});
