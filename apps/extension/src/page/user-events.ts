// The events a real user's click and typing make, as plain data (no DOM here, so a test needs no browser).
// execute.ts builds the DOM events from these plans and dispatches them. A content script cannot make trusted
// events (`isTrusted` stays false); everything else is as close to the real thing as the plan can say.

export interface PressEvent {
  type: string;
  /** Build it as a PointerEvent (else a MouseEvent). */
  pointer: boolean;
  init: {
    bubbles: true; cancelable: true; composed: true;
    clientX: number; clientY: number; button: 0; buttons: 0 | 1; detail: 0 | 1;
    pointerId?: 1; pointerType?: "mouse"; isPrimary?: true;
  };
}

/**
 * One left click at a point: the mouse comes over the element, moves, goes down, goes up, clicks. Pages listen to
 * different parts of this (custom widgets to pointerdown / mousedown only, some to mouseover first), and read the
 * point, the button and the click count: `el.click()` alone has no point and a click count of 0.
 */
export function pressEvents(clientX: number, clientY: number): PressEvent[] {
  const ev = (type: string, buttons: 0 | 1, detail: 0 | 1): PressEvent => {
    const pointer = type.startsWith("pointer") || type === "click"; // Chrome's click is a PointerEvent
    return {
      type, pointer,
      init: {
        bubbles: true, cancelable: true, composed: true, clientX, clientY, button: 0, buttons, detail,
        ...(pointer ? { pointerId: 1 as const, pointerType: "mouse" as const, isPrimary: true as const } : {}),
      },
    };
  };
  return [
    ev("pointerover", 0, 0), ev("mouseover", 0, 0), ev("pointermove", 0, 0), ev("mousemove", 0, 0),
    ev("pointerdown", 1, 0), ev("mousedown", 1, 1), ev("pointerup", 0, 0), ev("mouseup", 0, 1), ev("click", 0, 1),
  ];
}

/** The pointer is over the element (the first part) and the button press (the rest, from pointerdown). */
export function splitPress(events: PressEvent[]): { hover: PressEvent[]; press: PressEvent[] } {
  const at = events.findIndex((e) => e.type === "pointerdown");
  return at < 0 ? { hover: [], press: events } : { hover: events.slice(0, at), press: events.slice(at) };
}

interface KeyPress {
  type: "keydown" | "keypress" | "keyup";
  init: { bubbles: true; cancelable: true; composed: true; key: "Enter" | " "; code: "Enter" | "Space"; keyCode: 13 | 32; which: 13 | 32 };
}

/** One key press of Enter or Space (a click's keyboard way, F2): down, press, up. Old pages read keyCode / which. */
export function keyEvents(key: "Enter" | " "): KeyPress[] {
  const code = key === "Enter" ? "Enter" : "Space";
  const keyCode = key === "Enter" ? 13 : 32;
  return (["keydown", "keypress", "keyup"] as const).map((type) => ({
    type, init: { bubbles: true, cancelable: true, composed: true, key, code, keyCode, which: keyCode },
  }));
}

type TypeStep =
  | { set: true } // put the value into the field here (native setter)
  | { kind: "key"; type: "keydown" | "keyup"; init: { bubbles: true; cancelable: true; composed: true; key: string } }
  | { kind: "input"; type: "beforeinput" | "input"; init: { bubbles: true; cancelable: boolean; composed: true; inputType: string; data: string | null } };

/**
 * Typing a value into a focused field: beforeinput, the value, input (both say what was inserted, as a real
 * InputEvent does), inside one key press. Old pages read the field on keyup, newer ones on input.
 * The value goes only into events of the page that gets the value anyway; nothing here is kept.
 */
// shortcut: the whole value goes in as one insertion inside one key press (the key of its last character), not one key press per character — upgrade: type character by character when a site needs per-key handling (input masks, per-key search)
export function typeSteps(value: string): TypeStep[] {
  const inputType = value ? "insertText" : "deleteContentBackward";
  const data = value ? value : null;
  const input = (type: "beforeinput" | "input"): TypeStep =>
    ({ kind: "input", type, init: { bubbles: true, cancelable: type === "beforeinput", composed: true, inputType, data } });
  const key = (type: "keydown" | "keyup"): TypeStep =>
    ({ kind: "key", type, init: { bubbles: true, cancelable: true, composed: true, key: Array.from(value).pop() ?? "" } });
  const core: TypeStep[] = [input("beforeinput"), { set: true }, input("input")];
  return value ? [key("keydown"), ...core, key("keyup")] : core;
}

/**
 * Where the caret goes before a value is typed into a rich text box (contenteditable: Lexical, Draft, ProseMirror).
 * An empty box keeps an empty line (`<p><br></p>`): the caret goes into it. A box with text gets all of it selected,
 * so the value replaces it, as in a plain field.
 */
export const editableCaret = (hasText: boolean): "select_all" | "empty_line" => (hasText ? "select_all" : "empty_line");

/**
 * Ways to put a value into a rich text box, in order. Never `textContent =`: that replaces the editor's own nodes, so
 * the editor's model does not have the text and its next render loses it or breaks.
 *   exec_command  `document.execCommand("insertText")`: the browser's own editing, so the editor gets a real
 *                 beforeinput / textInput / input.
 *   paste         a `paste` event with the text in `clipboardData`: Lexical, Slate, ProseMirror, Draft and Quill read it.
 *   before_input  a cancelable beforeinput with the text (editors that insert on beforeinput).
 *   insert_node   a text node at the caret, then an input event. ONLY a plain contenteditable with no editor: an editor
 *                 (a chat app's Lexical) never draws a node it did not make, so the box looks filled but sends nothing.
 * Owner 6 Dec 2026 ("it never typed"): `took` is no longer "the command ran" but "the text is in the box now" (read
 * back by the content script after the editor's update). No way took: the TYPE fails `not_typed`.
 */
export type EditableWay = "exec_command" | "paste" | "before_input" | "insert_node";
export function nextEditableWay(tried: EditableWay | undefined, took: boolean, editor = true): EditableWay | undefined {
  if (took) return undefined;
  if (tried === undefined) return "exec_command";
  if (tried === "exec_command") return "paste";
  if (tried === "paste") return "before_input";
  if (tried === "before_input" && !editor) return "insert_node";
  return undefined;
}

const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF]/g;
const isDigit = (c: string | undefined): boolean => c !== undefined && c >= "0" && c <= "9";

/**
 * Compare form (local only): no zero-width chars, lower case, no spaces, no commas between digits (1,00,000), "/" as
 * "-" (dates). The decimal point, a minus and brackets are kept ("10.00" is not "1000", "-500" is not "500").
 * `gap[k]` says a space stood right before character k (gap[length] = trailing), so "+91 9876" still has a border.
 */
function compareForm(x: string): { s: string; gap: boolean[] } {
  const src = Array.from(x.replace(ZERO_WIDTH, ""));
  let s = "";
  const gap: boolean[] = [];
  let space = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (/\s/.test(c)) { space = true; continue; }
    if (c === ",") {
      if (isDigit(s[s.length - 1]) && isDigit(src[i + 1])) continue; // only a comma with a digit right after it
    }
    gap.push(space);
    space = false;
    s += c === "/" ? "-" : c.toLowerCase();
  }
  gap.push(space);
  return { s, gap };
}

/** A digit-like value must not run into digits, a decimal part, a minus or a bracket the page added next to it. */
function bordersOk(ns: { s: string; gap: boolean[] }, at: number, len: number, nv: string): boolean {
  const end = at + len;
  if (isDigit(nv[0]) && at > 0 && !ns.gap[at] && /[\d\-(.]/.test(ns.s[at - 1]!)) return false;
  if (isDigit(nv[nv.length - 1]) && end < ns.s.length && !ns.gap[end]) {
    const after = ns.s.slice(end);
    if (isDigit(after[0]) || /^[.,]\d*[1-9]/.test(after) || after[0] === ")") return false;
  }
  return true;
}

/** The visible text of a box (content script only): text nodes, `<img alt>` (chat app emoji), no zero-width chars. */
export function boxText(node: Node): string {
  if (node.nodeType === 3) return (node as Text).data;
  if (node.nodeType !== 1) return "";
  const el = node as Element;
  if (el.tagName === "IMG") return el.getAttribute("alt") ?? "";
  if (el.tagName === "BR") return " ";
  return Array.from(el.childNodes).map(boxText).join("");
}

/**
 * Owner 9 Dec: is the typed value in the box, and did the OLD text go? `before` is the box text before the TYPE (local
 * only: never sent, logged or stored). Pass when the shown text equals the value after normalisation, or it contains
 * the value and none of the old text (that was not part of the value) is left; so page-added text (autocomplete
 * "chin" -> "chinnu kumar", "+91 ", an affix, a quote block) passes while "hi" left in front of "chinnu" fails.
 * An empty value (a clear) passes when the box is empty.
 */
export const typedOk = (shown: string, value: string, before = ""): boolean => {
  const sh = compareForm(shown);
  const ns = sh.s;
  const nv = compareForm(value).s;
  if (value.trim() === "") return ns === "";
  if (nv === "") return shown.replace(ZERO_WIDTH, "").replace(/\s+/g, " ").trim() === value.replace(/\s+/g, " ").trim();
  if (ns === nv) return true;
  const nb = compareForm(before).s;
  const occurrences = (t: string): number[] => {
    const at: number[] = [];
    for (let i = ns.indexOf(t); t !== "" && i >= 0; i = ns.indexOf(t, i + 1)) at.push(i);
    return at;
  };
  const found = occurrences(nv);
  if (found.length !== 1) return false; // missing, or the value written twice
  const at = found[0]!;
  if (!bordersOk(sh, at, nv.length, nv)) return false;
  // Old text (2+ characters) must be gone, or be part of the value: every place it still shows must lie inside the match.
  return nb.length < 2 || occurrences(nb).every((i) => i >= at && i + nb.length <= at + nv.length);
};

/** The typed text is in the box (whitespace folded; the box may hold more, e.g. a signature). Content script only. */
export const textHas = (shown: string, value: string): boolean => {
  const fold = (x: string) => x.replace(/\s+/g, " ").trim();
  const v = fold(value);
  return v.length > 0 && fold(shown).includes(v);
};
