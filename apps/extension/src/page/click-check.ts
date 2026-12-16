// Where a click lands (F1) and whether the page reacted to it (F2), as pure rules on structural nodes and plain
// marks, so a test needs no browser. execute.ts reads the live DOM into these shapes and dispatches the events.
// Nothing here reads a field value or page text: names are aria-label / title / text of controls only, compared
// in the page and never sent anywhere.

/** The parts of an Element these rules read. Structural, so a test can pass a fake. */
export interface AimNode {
  readonly tagName: string;
  readonly parentElement: AimNode | null;
  readonly textContent: string | null;
  getAttribute(name: string): string | null;
  /** `Node` too, so a real Element fits (its `contains` takes any Node). */
  contains(other: AimNode | Node | null): boolean;
}

const NATIVE_CONTROL = new Set(["BUTTON", "INPUT", "SELECT", "TEXTAREA"]);
/** ARIA roles that are a control of their own (a row, a cell or a list item is not). */
const CONTROL_ROLES = new Set([
  "button", "link", "checkbox", "radio", "switch", "menuitem", "menuitemcheckbox", "menuitemradio", "tab", "option",
  "combobox", "textbox", "searchbox", "slider", "spinbutton", "treeitem",
]);

const squash = (s: string | null | undefined) => (s ?? "").replace(/[\s\u200b]+/g, " ").trim().toLowerCase();
const roleOf = (n: AimNode) => squash(n.getAttribute("role")).split(" ")[0] ?? "";
/** The node's own name: aria-label, else title. */
const ownName = (n: AimNode) => squash(n.getAttribute("aria-label")) || squash(n.getAttribute("title"));
const nameOf = (n: AimNode) => ownName(n) || squash((n.textContent ?? "").slice(0, 200));

/** A different control of its own at the point: the user's step means `el`, not this one ("Remove" on a link card). */
function otherControl(n: AimNode, el: AimNode): boolean {
  const tag = n.tagName.toUpperCase();
  if (NATIVE_CONTROL.has(tag)) return true;
  if (tag === "A") return n.getAttribute("href") !== null;
  const own = ownName(n);
  return CONTROL_ROLES.has(roleOf(n)) && own !== "" && own !== nameOf(el);
}

/**
 * F1: the element that gets the click events. Synthetic events bubble UP only, so they must start at the deepest
 * element at the point (`hit`), as a real click does: a page's handler often sits on an inner div of a row
 * (a chat app's chat list: role=row > role=gridcell[tabindex] > spans) and never hears an event dispatched on the
 * outer row. `el` itself when nothing (or `el`) is at the point, the point is outside `el` (a styled input under its
 * label), or a different control sits at the point inside `el` (a button on a link card).
 */
export function aimTarget<T extends AimNode>(el: T, hit: T | null): { target: T; usedHit: boolean } {
  if (!hit || hit === el || !el.contains(hit)) return { target: el, usedHit: false };
  for (let n: AimNode | null = hit; n && n !== el; n = n.parentElement) if (otherControl(n, el)) return { target: el, usedHit: false };
  return { target: hit, usedHit: true };
}

/**
 * A cheap mark of the page, taken before and after a click (F2). Counts and element ids only: no text, no value.
 *   href       location.href
 *   focus      id of the focused element (0 = none / body; SELF_FOCUS = the clicked element or inside it)
 *   controls   elements that are interactive (a[href], button, [role], [tabindex], ...)
 *   states     ids + aria-selected / aria-current / aria-expanded / aria-pressed / aria-checked / checked flags
 *   editables  [contenteditable] boxes (a chat's message box appears when the chat opens)
 *   nodes      all elements;  text  length of the body text (the length only);  busy  aria-busy / disabled controls
 */
export interface PageMark {
  href: string;
  focus: number;
  controls: number;
  states: string;
  editables: number;
  nodes: number;
  text: number;
  busy: number;
}

/** Focus on the clicked element (or the row the Enter goes to): our own doing, not the page's. */
export const SELF_FOCUS = -1;

/** True when anything in the mark changed. Focus moving onto the clicked element itself does not count. */
export function pageReacted(before: PageMark, after: PageMark): boolean {
  const focusMoved = after.focus !== SELF_FOCUS && after.focus !== before.focus;
  return focusMoved || before.href !== after.href || before.controls !== after.controls || before.states !== after.states
    || before.editables !== after.editables || before.nodes !== after.nodes || before.text !== after.text || before.busy !== after.busy;
}

/**
 * A click on a text box (or the row that holds one) that already has the focus changes nothing: the box is focused,
 * which is what the step asked for. The reply is ok ("focused"), not `no_effect`, so the explorer does not repeat the
 * step. `activeIsTextBox`: the focused element is an input, textarea, contenteditable or role=textbox. Never a key press.
 */
export const focusedTextBox = (after: PageMark, activeIsTextBox: boolean): boolean => after.focus === SELF_FOCUS && activeIsTextBox;

/**
 * F2 ways to click, in order. Each next way runs only when the page did not react to the one before.
 *   pointer       the pointer + mouse events at the point (F1 target)
 *   other_target  the same events on the clicked element itself when F1 used the point (handlers that check
 *                 `event.target`), or on the element's label when F1 used the element
 *   enter_key     focus the row (its [tabindex]) and press Enter: list widgets open an item on Enter
 *   space_key     Space, for role=button / checkbox only
 * Then stop: the reply is `no_effect`.
 */
export type ClickWay = "pointer" | "other_target" | "enter_key" | "space_key";

export function clickWays(c: { retry: boolean; otherTarget: boolean; space: boolean }): ClickWay[] {
  if (!c.retry) return ["pointer"];
  return ["pointer", ...(c.otherTarget ? ["other_target" as const] : []), "enter_key", ...(c.space ? ["space_key" as const] : [])];
}

/** What `mayRetry` needs to know of the clicked control. `name` is its aria-label / title / text (in the page only). */
interface RetryInfo {
  tag: string;
  /** `type` of a button / input, else null. */
  type: string | null;
  role: string;
  name: string;
  /** A button that belongs to a form. */
  inForm: boolean;
  /** The control is, is inside, or holds a text box or message box (input, textarea, contenteditable). */
  editable: boolean;
  /**
   * Review 6 Dec: the control or the row that gets the key is inside a form, a dialog or an alert dialog, or the row
   * looks like a gate. Enter there can reach the page's own "Enter = submit / confirm" handler (R4).
   */
  guarded: boolean;
}

/** Native controls (button, link, input, select, summary, label) get a synthetic click right the first time. */
const NATIVE_TAGS = new Set(["BUTTON", "A", "INPUT", "SELECT", "SUMMARY", "LABEL", "TEXTAREA", "OPTION"]);

const SEND_WORD = /\b(send|submit)\b/i;

/**
 * May the click be tried again in another way (a second dispatch, Enter, Space)? Never on a send or submit control
 * (D-108: the user presses Send; a repeat could send twice), never in or around a message box (Enter there sends),
 * never inside a form or dialog (Enter there submits or confirms), and never on a native control.
 */
export function mayRetry(c: RetryInfo): boolean {
  if (c.editable || c.guarded || SEND_WORD.test(c.name)) return false;
  const tag = c.tag.toUpperCase();
  // Review 6 Dec: a native control's handler always gets the synthetic click, so "no change in time" means a slow
  // page, not a missed handler. A second way would press "Add item", "Delete" or "Next" twice. Only div-like rows
  // (the chat app's chat list) get the other ways.
  if (NATIVE_TAGS.has(tag)) return false;
  if (tag === "INPUT" && (c.type === "submit" || c.type === "image")) return false;
  if (tag === "BUTTON" && c.type === "submit" && c.inForm) return false;
  return true;
}

/**
 * M12 J3 (D-cc2): may an approved click go to a control whose own label is of gate kind `kind`? Only SUBMIT (Submit,
 * Send, File) or no gate word at all (the declaration page's "Save" is SUBMIT by the page, not by its label). PAYMENT,
 * OTP, CAPTCHA, LOGIN and every signing kind never: those stay the user's (R4) even after a Yes.
 */
export const mayApprovedClick = (kind: string | undefined, login = false): boolean =>
  kind === undefined || kind === "SUBMIT" || (login && kind === "LOGIN"); // D-stop: a Login button only on code's own login press

/**
 * J4 (D-rev12): the saved password is typed only in the TOP frame of the login page's own host (the host the server
 * named the secret by). A child iframe or another host (the run started on site A, the login is on B) = no fill.
 */
export const mayFillSecretHere = (here: { top: boolean; hostname: string }, host: string): boolean =>
  here.top && host !== "" && here.hostname.toLowerCase() === host;

/**
 * J6 (D-rev12): the user's stop during a CLICK. Before any press: `aborted` (nothing was clicked). After a press:
 * ok with the way pressed, so a snapshot follows and the AI does not click a second time.
 */
export const abortedClick = <W extends string>(pressed: W | undefined): { ok: true; way: W } | { ok: false; failure: "aborted" } =>
  pressed === undefined ? { ok: false, failure: "aborted" } : { ok: true, way: pressed };

/**
 * D-stop (login by code): the page side of code's Login press. The button sits in the top frame and its form (or, with no form, the
 * page) has exactly ONE password box, which holds a value (its length only is read, never the value).
 */
export const loginFilledHere = (here: { top: boolean; passwordLengths: readonly number[] }): boolean =>
  here.top && here.passwordLengths.length === 1 && here.passwordLengths[0]! > 0;
