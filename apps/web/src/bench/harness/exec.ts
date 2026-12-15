/**
 * CORE2-0 bench: the act executor on jsdom (the fake extension's content script). jsdom cannot run the real
 * `apps/extension/src/page/execute.ts` (no isContentEditable, execCommand, DataTransfer, elementFromPoint, layout), so
 * this executor does the same acts the same way where jsdom allows, and reuses the extension's PURE rules:
 *   - click-check.ts: aimTarget (F1), clickWays / mayRetry (F2 ways: pointer, other target, Enter, Space), pageReacted;
 *   - hands.ts: approveTargetIn / secretBoxIn (J3 approved click, J4 secret fill);
 *   - @orchesh/snapshot: fromDom + snapshot + scanGates (the real value-blind snapshot and gate rules).
 * CLICK: pointer events on the deepest element at the "point" (the first-child chain: jsdom has no layout), then the
 * other ways while the page does not react; `no_effect` when none worked. TYPE: an <input> gets its value + input
 * events and is READ BACK (D-147); a contenteditable box gets `beforeinput` insertText (then a raw text node) and is
 * read back after the page settled: `not_typed` when the text is not there. SELECT: a native <select> by option text.
 * Drift guard: contract.bench.ts checks every frame this fake sends against `zClientFrame` and the failure codes
 * against CONTRACT.md §5.3.
 */
import { dirOfRects, gateOfControl, gateOfFacts, scanGates, fromDom, snapshot, type DomLike, type GateScan, type Snapshot } from "@orchesh/snapshot";
import type { ApproveTarget, Check } from "@orchesh/shared";
import { aimTarget, clickWays, loginFilledHere, mayApprovedClick, mayRetry, pageReacted, SELF_FOCUS, type PageMark } from "../../../../extension/src/page/click-check";
import { approveTargetIn, loginTargetIn, secretBoxIn } from "../../../../extension/src/hands";
import { choose, isChoiceItem, isOpener } from "../../../../extension/src/page/choose";
import type { Tab } from "./browser";

export interface Look {
  tabId: number;
  snapshot: Snapshot;
  refs: (Element | undefined)[];
  epoch: number;
  scan: GateScan;
  url: string;
}

export type ExecReply = { ok: true } | { ok: false; failure: string };

let epochs = 0;

/** The value-blind snapshot of the tab's page (the real snapshotter, with jsdom hidden / pointer predicates). */
export function look(tab: Tab, staticSet?: ReadonlySet<string>): Look {
  const w = tab.window;
  // jsdom: `hidden` and aria-hidden are read by the snapshotter itself; the fixtures hide with those, not CSS. The
  // pointer cursor is read from inline style (getComputedStyle per node is too slow for the bench).
  const inlinePointer = (e: Element | null) => !!e && (e as HTMLElement).style?.cursor === "pointer";
  const pointer = (n: DomLike) => {
    const e = n as unknown as Element;
    return e instanceof w.Element && inlinePointer(e) && !inlinePointer(e.parentElement);
  };
  // D-rev35/36: jsdom has no layout. An item's ROW (the region's direct child) is laid out from its CSS: `margin-left:auto`
  // = pushed to the right edge, else the left edge; dirOfRects judges it as in the extension. A region is a log / list /
  // feed or a box with overflow-y auto / scroll; its number is the order of first use.
  const regionOf = (e: Element): Element | null => {
    const p = e.parentElement;
    if (!p || p === w.document.body || p === w.document.documentElement) return null;
    return ["log", "list", "feed"].includes(p.getAttribute("role") ?? "") || /auto|scroll|overlay/.test(w.getComputedStyle(p).overflowY) ? p : regionOf(p);
  };
  const dirOf = (n: DomLike) => {
    const e = n as unknown as Element;
    if (!(e instanceof w.Element)) return undefined;
    const region = regionOf(e);
    if (!region) return undefined;
    const reg = `${region.getAttribute("role") || "scroll"}.${region.id}`;
    // The bubble: the highest ancestor below the region that is narrower than the region (it sets a max-width);
    // the full-width wrappers and rows around it set none. Its side: `margin-left:auto` = pushed to the right edge.
    let bubble: Element | null = null;
    for (let x: Element | null = e; x && x !== region; x = x.parentElement) {
      const mw = w.getComputedStyle(x).maxWidth;
      if (mw && mw !== "none") bubble = x;
    }
    // Only a message log has bubbles; a chat list's rows span the region (no side), as in the real browser.
    if (!bubble || region.getAttribute("role") !== "log") return { reg };
    const right = w.getComputedStyle(bubble).marginLeft === "auto";
    const rtl = w.getComputedStyle(region).direction === "rtl";
    const dir = dirOfRects(right ? { left: 400, right: 790 } : { left: 10, right: 400 }, { left: 0, right: 800 }, rtl);
    return dir ? { dir, reg } : { reg };
  };
  const r = snapshot(fromDom(w.document.body as unknown as DomLike, undefined, pointer, dirOf), {
    url: tab.url,
    ...(staticSet ? { staticSet: () => staticSet } : {}),
  });
  return { tabId: tab.id, snapshot: r.snapshot, refs: r.refs.map((x) => x as unknown as Element | undefined), epoch: ++epochs, scan: scanGates(r.snapshot), url: tab.url };
}

/** CONTRACT §5.2 `check` from the before / after looks (same rules as background.ts `expectCheck`). */
export function expectCheck(before: Look | undefined, after: Look, actedEl: Element | undefined, targetId: number | undefined): Check {
  const errs = (s: Snapshot | undefined) => (s?.els ?? []).filter((e) => e.role === "error");
  const was = new Set(errs(before?.snapshot).map((e) => e.label ?? ""));
  const now = errs(after.snapshot);
  const tb = before && targetId !== undefined ? before.snapshot.els[targetId] : undefined;
  const actedId = actedEl ? after.refs.indexOf(actedEl) : -1;
  const ta = actedId >= 0 ? after.snapshot.els[actedId] : undefined;
  const check: Check = {
    before_epoch: before ? before.epoch : null,
    page_changed: !before || before.snapshot.page_sig !== after.snapshot.page_sig,
    url_changed: !before || before.snapshot.url_path !== after.snapshot.url_path,
    target_after: actedId >= 0 ? actedId : null,
    errors_before: errs(before?.snapshot).length,
    errors_after: now.length,
    new_error: now.some((e) => !was.has(e.label ?? "")) || ta?.state === "error",
  };
  if (tb?.state) check.state_before = tb.state;
  if (ta?.state) check.state_after = ta.state;
  return check;
}

// ── page marks (click-check.ts PageMark) ──────────────────────────────────────────────────────────────────────

const ids = new WeakMap<Element, number>();
let nextMark = 1;
const markId = (e: Element) => {
  let n = ids.get(e);
  if (!n) ids.set(e, (n = nextMark++));
  return n;
};

function markPage(tab: Tab, self: Element[]): PageMark {
  const d = tab.document;
  const all = Array.from(d.querySelectorAll("*"));
  const active = d.activeElement && d.activeElement !== d.body ? d.activeElement : null;
  const focus = !active ? 0 : self.some((s) => s === active || s.contains(active)) ? SELF_FOCUS : markId(active);
  const controls = d.querySelectorAll("a[href],button,input,select,textarea,[role],[tabindex]").length;
  const states = Array.from(d.querySelectorAll('[aria-selected="true"],[aria-current],[aria-expanded],[aria-pressed],[aria-checked],input:checked'))
    .map((e) => `${markId(e)}:${e.getAttribute("aria-selected")}|${e.getAttribute("aria-expanded")}|${(e as HTMLInputElement).checked ?? ""}`).join(",");
  return {
    href: tab.url, focus, controls, states,
    editables: d.querySelectorAll('[contenteditable="true"],[contenteditable=""]').length,
    nodes: all.length, text: (d.body?.textContent ?? "").length,
    busy: d.querySelectorAll('[aria-busy="true"],:disabled').length,
  };
}

// ── CLICK ──────────────────────────────────────────────────────────────────────────────────────────────────────

const roleOf = (e: Element) => (e.getAttribute("role") ?? "").trim().split(/\s+/)[0] ?? "";
/** jsdom has no layout: the "point" is the deepest element down the first-child chain (a row's name span). */
function hitOf(el: Element): Element {
  let n = el;
  while (n.firstElementChild && !["INPUT", "BUTTON", "SELECT", "TEXTAREA"].includes(n.tagName)) {
    const kids = Array.from(n.children).filter((c) => c.getAttribute("aria-hidden") !== "true");
    if (!kids[0]) break;
    n = kids[0];
  }
  return n;
}

function pressOn(tab: Tab, target: Element): void {
  const w = tab.window;
  const init = { bubbles: true, cancelable: true, composed: true, button: 0 };
  for (const t of ["pointerover", "pointerenter", "mouseover", "pointerdown", "mousedown"]) {
    target.dispatchEvent(t.startsWith("pointer") ? new w.PointerEvent(t, init) : new w.MouseEvent(t, init));
  }
  if (target instanceof w.HTMLElement) target.focus();
  for (const t of ["pointerup", "mouseup", "click"]) {
    target.dispatchEvent(t.startsWith("pointer") ? new w.PointerEvent(t, init) : new w.MouseEvent(t, init));
  }
}

const NESTED_SEL = "h1,h2,h3,h4,h5,h6,img,picture,video,li";
const CONTROL_SEL = "button,input[type=submit],input[type=button],input[type=image],[role=button],[role=tab],[role=link],a[href]";
const GUARD_SEL = "form, dialog, [role=dialog], [role=alertdialog]";

/** Mirror of execute.ts rowHoldsGate. */
function rowHoldsGate(tab: Tab, row: Element): boolean {
  if (gateOfControl("button", `${row.getAttribute("aria-label") ?? ""} ${row.getAttribute("title") ?? ""}`.trim(), false, true) !== undefined) return true;
  return Array.from(row.querySelectorAll(CONTROL_SEL)).slice(0, 30).some((c) => looksLikeGate(tab, c));
}

function looksLikeGate(tab: Tab, el: Element): boolean {
  const w = tab.window;
  const input = el instanceof w.HTMLInputElement;
  const own = input ? (["submit", "button", "reset", "image"].includes(el.type) ? el.value : "") : (el.textContent ?? "").slice(0, 200);
  return gateOfFacts({
    tag: el.tagName, type: input ? el.type : null, role: el.getAttribute("role"),
    labels: [el.getAttribute("aria-label"), el.getAttribute("title"), own],
    nested: !input && el.querySelector(NESTED_SEL) !== null,
  }) !== undefined;
}

/** Mirror of execute.ts retryInfo: a row wrapper is guarded when it holds a real gate control (rowHoldsGate). */
function retryInfo(tab: Tab, el: Element, row: Element | null, editable: boolean): Parameters<typeof mayRetry>[0] {
  const rowName = row && row !== el ? `${row.getAttribute("aria-label") ?? ""} ${row.getAttribute("title") ?? ""}` : "";
  const guarded = [el, row].some((n) => !!n && !!n.closest(GUARD_SEL)) || (!!row && row !== el && rowHoldsGate(tab, row));
  return {
    tag: el.tagName, type: el.getAttribute("type"), role: roleOf(el),
    name: `${el.getAttribute("aria-label") ?? ""} ${el.getAttribute("title") ?? ""} ${(el.textContent ?? "").slice(0, 200)} ${rowName}`.trim(),
    inForm: !!el.closest("form"), editable, guarded,
  };
}

async function click(tab: Tab, el: Element): Promise<ExecReply> {
  const w = tab.window;
  if ((el as HTMLButtonElement).disabled) return { ok: false, failure: "no_match" };
  const a = aimTarget(el, hitOf(el));
  const row = (el.closest("[tabindex]") as HTMLElement | null) ?? null;
  const editable = !!el.closest('[contenteditable="true"]') || !!el.querySelector('input,textarea,[contenteditable="true"]');
  const retry = mayRetry(retryInfo(tab, el, row, editable));
  const ways = clickWays({ retry, otherTarget: a.usedHit, space: [el, row].some((n) => n && (roleOf(n) === "button" || roleOf(n) === "checkbox")) });
  const self = [el, ...(row ? [row] : [])];
  const startUrl = tab.url;
  const startDom = tab.dom;
  for (const way of ways) {
    const before = markPage(tab, self);
    if (way === "pointer") pressOn(tab, a.target);
    else if (way === "other_target") pressOn(tab, el);
    else {
      if (!row?.isConnected) continue;
      row.focus();
      const key = way === "enter_key" ? "Enter" : " ";
      for (const t of ["keydown", "keypress", "keyup"]) row.dispatchEvent(new w.KeyboardEvent(t, { key, code: key === "Enter" ? "Enter" : "Space", bubbles: true, cancelable: true }));
    }
    await tab.settle();
    if (tab.dom !== startDom || tab.url !== startUrl) return { ok: true }; // the page left (navigation)
    if (pageReacted(before, markPage(tab, self))) return { ok: true };
    if (!el.isConnected) return { ok: true };
  }
  return { ok: false, failure: "no_effect" };
}

// ── TYPE / SELECT ────────────────────────────────────────────────────────────────────────────────────────────

const TEXT_TYPES = new Set(["text", "search", "email", "tel", "url", "number", "date", "month", "time", "datetime-local", ""]);
const squash = (s: string) => s.replace(/[\s\u200b]+/g, " ").trim();
const holds = (shown: string, value: string) => squash(shown).includes(squash(value));

async function typeEditable(tab: Tab, el: HTMLElement, value: string): Promise<ExecReply> {
  const w = tab.window;
  const caret = () => {
    el.focus();
    const sel = w.getSelection();
    const range = w.document.createRange();
    range.selectNodeContents(el);
    if (!(el.textContent ?? "").trim()) range.collapse(true);
    sel?.removeAllRanges();
    sel?.addRange(range);
    return range;
  };
  // Way 1: beforeinput insertText (Lexical, Slate, ProseMirror take this). Way 2: a raw text node + input.
  caret();
  el.dispatchEvent(new w.InputEvent("beforeinput", { bubbles: true, cancelable: true, composed: true, inputType: "insertText", data: value }));
  await tab.settle();
  if (el.isConnected && holds(el.textContent ?? "", value)) return { ok: true };
  const range = caret();
  range.deleteContents();
  range.insertNode(w.document.createTextNode(value));
  el.dispatchEvent(new w.InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: value }));
  await tab.settle();
  return el.isConnected && holds(el.textContent ?? "", value) ? { ok: true } : { ok: false, failure: "not_typed" };
}

async function type(tab: Tab, el: Element, value: string | undefined, submit = false): Promise<ExecReply> {
  const w = tab.window;
  if (value === undefined) return { ok: false, failure: "invalid_act" };
  if (el instanceof w.HTMLInputElement && el.type === "password") return { ok: false, failure: "gate" };
  const ce = el.getAttribute("contenteditable");
  if (el instanceof w.HTMLElement && (ce === "" || ce === "true")) return typeEditable(tab, el, value);
  if (!(el instanceof w.HTMLTextAreaElement || (el instanceof w.HTMLInputElement && TEXT_TYPES.has(el.type)))) return { ok: false, failure: "no_match" };
  if (el.disabled || el.readOnly) return { ok: false, failure: "no_match" };
  el.focus();
  el.select();
  el.value = value;
  el.dispatchEvent(new w.InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
  await tab.settle();
  if (!el.isConnected || !holds(el.value, value)) return { ok: false, failure: "not_typed" };
  el.dispatchEvent(new w.Event("change", { bubbles: true }));
  // CORE3-A2: as the extension's pressEnter: only a text <input> and never in a form with a password box; the key goes
  // to the page first, and a key it did not handle submits the form (jsdom's synthetic Enter does not).
  if (submit && el instanceof w.HTMLInputElement && !el.form?.querySelector('input[type="password"]')) {
    let handled = false;
    for (const t of ["keydown", "keypress", "keyup"]) {
      const ev = new w.KeyboardEvent(t, { key: "Enter", code: "Enter", bubbles: true, cancelable: true });
      el.dispatchEvent(ev);
      if (ev.defaultPrevented) handled = true;
    }
    if (!handled && el.form?.isConnected) el.form.requestSubmit();
    await tab.settle();
    return { ok: true };
  }
  el.blur();
  await tab.settle();
  return { ok: true };
}

/** jsdom has no layout: shown = not inside [hidden] / aria-hidden (the bench pages hide with those, as `look` reads them). */
const shownIn = (el: Element) => !el.closest('[hidden],[aria-hidden="true"]');

/**
 * D-choices: SELECT by value on a menu opener, a radio group or a menu item = the extension's CHOOSE (the SAME
 * apps/extension/src/page/choose.ts), with the bench's press and settle. A native select keeps the path below.
 */
async function chooseIn(tab: Tab, el: Element, value: string | undefined, option: string | undefined): Promise<ExecReply> {
  const want = option ?? value;
  if (want === undefined) return { ok: false, failure: "invalid_act" };
  if (!isChoiceItem(el) && !isOpener(el)) return { ok: false, failure: "no_match" };
  const r = await choose(el, want, {
    shown: shownIn,
    press: (e) => pressOn(tab, e),
    settle: async (ok) => { await tab.settle(); return ok(); },
    isGate: (e) => looksLikeGate(tab, e),
  });
  await tab.settle();
  return r === "ok" ? { ok: true } : { ok: false, failure: r === "gate" ? "gate" : "no_match" };
}

async function select(tab: Tab, el: Element, value: string | undefined, option: string | undefined): Promise<ExecReply> {
  const w = tab.window;
  if (!(el instanceof w.HTMLSelectElement)) return chooseIn(tab, el, value, option);
  if (el.disabled) return { ok: false, failure: "no_match" };
  const want = squash(option ?? value ?? "").toLowerCase();
  const i = Array.from(el.options).findIndex((o) => squash(o.text).toLowerCase() === want || o.value.toLowerCase() === want);
  if (i < 0) return { ok: false, failure: "no_match" };
  el.selectedIndex = i;
  el.dispatchEvent(new w.Event("input", { bubbles: true }));
  el.dispatchEvent(new w.Event("change", { bubbles: true }));
  return { ok: true };
}

/** Feature #8: the bytes the fake extension fetched from the files route for an UPLOAD (used once, then dropped). */
export interface BenchFile { name: string; mime: string; bytes: Buffer }

/** UPLOAD as the content script does it: the file goes onto the file input, then `input` and `change` fire (jsdom has no DataTransfer). */
function upload(tab: Tab, el: Element, file: BenchFile | undefined): ExecReply {
  const w = tab.window;
  if (!(el instanceof w.HTMLInputElement) || el.type !== "file" || el.disabled) return { ok: false, failure: "no_match" };
  if (!file) return { ok: false, failure: "file_unavailable" };
  const f = new w.File([new Uint8Array(file.bytes)], file.name, { type: file.mime });
  Object.defineProperty(el, "files", { configurable: true, value: Object.assign([f], { item: (i: number) => (i === 0 ? f : null) }) });
  el.dispatchEvent(new w.Event("input", { bubbles: true }));
  el.dispatchEvent(new w.Event("change", { bubbles: true }));
  return { ok: true };
}

export interface ActIn {
  op: string;
  target_id?: number;
  /** Live run 4: DRAG's drop place. */
  to_id?: number;
  file?: string;
  option?: string;
  submit?: boolean;
}

/** One act on the look it was resolved on (`epoch` checked by the caller). */
export async function execAct(tab: Tab, at: Look, act: ActIn, value: string | undefined, file?: BenchFile): Promise<{ reply: ExecReply; el?: Element }> {
  if (act.op === "SCROLL" && act.target_id === undefined) return { reply: { ok: true } };
  if (act.target_id === undefined) return { reply: { ok: false, failure: "invalid_act" } };
  const el = at.refs[act.target_id];
  if (!el?.isConnected) return { reply: { ok: false, failure: "stale_target" } };
  if (act.op === "SCROLL") return { reply: { ok: true }, el };
  // R1: a gate control of this look (secret field, captcha / OTP box, login field, gate button).
  if (at.scan.controls.has(act.target_id)) return { reply: { ok: false, failure: "gate" }, el };
  if (act.op === "CLICK") {
    if (looksLikeGate(tab, el)) return { reply: { ok: false, failure: "gate" }, el };
    return { reply: await click(tab, el), el };
  }
  if (act.op === "TYPE") return { reply: await type(tab, el, value, act.submit === true), el };
  if (act.op === "SELECT") return { reply: await select(tab, el, value, act.option), el };
  if (act.op === "UPLOAD") return { reply: upload(tab, el, file), el };
  if (act.op === "DRAG") {
    const to = act.to_id === undefined ? undefined : at.refs[act.to_id];
    if (act.to_id === undefined || !to?.isConnected) return { reply: { ok: false, failure: "stale_target" }, el };
    if (at.scan.controls.has(act.to_id) || looksLikeGate(tab, to) || looksLikeGate(tab, el)) return { reply: { ok: false, failure: "gate" }, el };
    return { reply: await drag(tab, el, to), el };
  }
  return { reply: { ok: false, failure: "invalid_act" }, el };
}

/**
 * Live run 4: DRAG as the content script does it (execute.ts `drag`): HTML5 drag events on the draggable item and the
 * place with ONE shared DataTransfer (jsdom has none: a small one stands in), the drop only where the page cancelled
 * dragenter / dragover; then the pointer way. `no_effect` when the page changed nothing.
 */
async function drag(tab: Tab, src: Element, dst: Element): Promise<ExecReply> {
  const w = tab.window;
  const from = src.closest('[draggable="true"]') ?? src;
  if (from === dst || from.contains(dst)) return { ok: false, failure: "invalid_act" };
  const mark = () => `${from.parentElement ? Array.prototype.indexOf.call(from.parentElement.children, from) : -1}|${from.textContent}|${dst.textContent}|${w.document.body.innerHTML.length}`;
  const before = mark();
  const store = new Map<string, string>();
  const dt = { effectAllowed: "all", dropEffect: "none", setData: (k: string, v: string) => void store.set(k, v), getData: (k: string) => store.get(k) ?? "" };
  const ev = (type: string, on: Element) => {
    const e = new w.MouseEvent(type, { bubbles: true, cancelable: type !== "dragleave" && type !== "dragend", composed: true });
    Object.defineProperty(e, "dataTransfer", { value: dt });
    return on.dispatchEvent(e);
  };
  if (ev("dragstart", from)) {
    ev("drag", from);
    const entered = !ev("dragenter", dst);
    const over = !ev("dragover", dst);
    if (entered || over) ev("drop", dst);
    else ev("dragleave", dst);
    ev("dragend", from);
    await tab.settle();
    if (mark() !== before) return { ok: true };
  }
  const init = { bubbles: true, cancelable: true, composed: true, button: 0 };
  from.dispatchEvent(new w.PointerEvent("pointerdown", init));
  from.dispatchEvent(new w.MouseEvent("mousedown", init));
  dst.dispatchEvent(new w.PointerEvent("pointermove", init));
  dst.dispatchEvent(new w.MouseEvent("mousemove", init));
  dst.dispatchEvent(new w.PointerEvent("pointerup", init));
  dst.dispatchEvent(new w.MouseEvent("mouseup", init));
  await tab.settle();
  return mark() !== before ? { ok: true } : { ok: false, failure: "no_effect" };
}

/** J3: the one approved click (pointer way only, never a second way). */
export async function approvedClick(tab: Tab, target: ApproveTarget, pageSig: string, login = false): Promise<{ ok: true } | { ok: false; failure: string }> {
  const at = look(tab);
  const m = login ? loginTargetIn(at.snapshot, at.scan, target, pageSig) : approveTargetIn(at.snapshot, at.scan, target, pageSig);
  if (!("id" in m)) return { ok: false, failure: m.failure };
  const el = at.refs[m.id];
  if (!el) return { ok: false, failure: "not_found" };
  const w = tab.window;
  const input = el instanceof w.HTMLInputElement;
  if (input && !["submit", "button", "reset", "image"].includes(el.type)) return { ok: false, failure: "gate" };
  // Same call as the extension's approvedClick (execute.ts): each own label judged alone, an approved target is a button.
  const kind = gateOfFacts({
    tag: el.tagName, type: input ? el.type : null, role: input || el instanceof w.HTMLAnchorElement ? null : "button",
    labels: [el.getAttribute("aria-label"), el.getAttribute("title"), input ? el.value : (el.textContent ?? "").slice(0, 200)],
    nested: !input && el.querySelector(NESTED_SEL) !== null,
  })?.kind;
  if (!mayApprovedClick(kind, login)) return { ok: false, failure: "refused" };
  if (login) {
    // Same page-side check as execute.ts: the button's form has ONE password box that holds a value (length only); the bench tab is a top frame.
    const pw = [...(el.closest("form") ?? tab.document).querySelectorAll<HTMLInputElement>('input[type="password"]')];
    if (!loginFilledHere({ top: true, passwordLengths: pw.map((p) => p.value.length) })) return { ok: false, failure: "gate" };
  }
  pressOn(tab, el);
  await tab.settle();
  return { ok: true };
}

/** J4: the saved password into the login page's one password box (top frame of `host` only). */
export async function secretFill(tab: Tab, host: string, pageSig: string, value: string): Promise<boolean> {
  if (new URL(tab.url).hostname !== host) return false;
  const at = look(tab);
  const m = secretBoxIn(at.snapshot, at.scan, pageSig);
  if (!("id" in m)) return false;
  const el = at.refs[m.id];
  const w = tab.window;
  if (!(el instanceof w.HTMLInputElement) || el.type !== "password") return false;
  el.focus();
  el.value = value;
  el.dispatchEvent(new w.InputEvent("input", { bubbles: true }));
  el.dispatchEvent(new w.Event("change", { bubbles: true }));
  el.blur();
  await tab.settle();
  return true;
}
