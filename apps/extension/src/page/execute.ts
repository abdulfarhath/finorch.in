// B5.4 executor in the page (docs/04 §4, docs/03 swap-in). Runs one act from the service worker on the live
// element of the snapshot the server acted on. Replies `{ok:true}` or `{ok:false, failure}`: never page text.
// The real value (TYPE / SELECT) and file bytes (UPLOAD) are used once and dropped: taken out of the request
// into a local variable at typing time, overwritten right after, never stored or logged (R2, docs/11 §2).
import { z } from "zod";
import { zRunAct } from "@orchesh/shared";
import { gateOfControl } from "./gates.ts";
import { ghostTo, hideGhost } from "./ghost-cursor.ts";
import { armSettle } from "./settle.ts";
import { epoch, gated, markActed, refs } from "./snapshot.ts";
import { editableCaret, nextEditableWay, pressEvents, typeSteps } from "./user-events.ts";

const OP = { CLICK: "CLICK", TYPE: "TYPE", SELECT: "SELECT", UPLOAD: "UPLOAD", SCROLL: "SCROLL" } as const;

/** Executor failures (CONTRACT.md `result.failure`). Names match the resolver failure classes where one exists. */
export const zExecFailure = z.enum([
  "invalid_act", // request or act failed validation, or op not runnable here
  "stale_target", // epoch is not the current snapshot's, or the element left the page
  "occluded", // another element covers the target centre (modal, overlay)
  "gate", // looks like a gate control (submit, pay, login...) or a password field: human only (R1)
  "no_match", // element is not the right kind for the op, disabled, or the option is not there
  "value_expired", // value older than its TTL (30 s max)
  "file_unavailable", // UPLOAD without usable file bytes
  "exec_error", // the page threw while acting
  "no_page", // worker: no run tab or no content script reply
  "snapshot_failed", // worker: act ran (or not) but no fresh snapshot could be taken
  // FX5.3 OPEN (worker only)
  "open_bad_url", // OPEN url is not https (http only for localhost) or not a URL
  "open_not_allowed", // OPEN host is not on the allow-list (no confirmed site rule)
  "open_not_granted", // OPEN host is on the allow-list but the user has not allowed it in the side panel
  // FX7.1 / FX5.5: states in which the worker refuses every act (no snapshot is sent)
  "human_step", // the user is doing the stuck step
  "paused", // the user pressed pause
  "taken_over", // the user took over the run by hand
]);
export type ExecFailure = z.infer<typeof zExecFailure>;
export type ExecReply = { ok: true } | { ok: false; failure: ExecFailure };

/** Worker -> content script. `file.b64` because runtime messages are JSON (no ArrayBuffer). */
export const zExecRequest = z.strictObject({
  type: z.literal("do"),
  act: zRunAct,
  /** Snapshot epoch the server acted on. */
  epoch: z.int().min(0).optional(),
  value: z.string().max(4096).optional(),
  /** Value expiry, ms since 1970 (worker receive time + value_ttl_ms, max 30 s). */
  deadline: z.number().optional(),
  file: z
    .strictObject({
      name: z.string().regex(/^[a-z0-9_]{1,60}\.[a-z]{2,4}$/),
      mime: z.string().regex(/^[a-z]+\/[a-z0-9.+-]+$/),
      b64: z.string().max(14_000_000),
    })
    .optional(),
});
export type ExecRequest = z.infer<typeof zExecRequest>;

const OK: ExecReply = { ok: true };
const fail = (failure: ExecFailure): ExecReply => ({ ok: false, failure });

const TEXT_TYPES = new Set(["text", "email", "tel", "number", "search", "url", "date", "month", "time", "datetime-local"]);
const BUTTON_TYPES = new Set(["submit", "button", "reset", "image"]);

/** SELECT by `option`: the option label the AI saw in the snapshot (static text, not a session value). */
function wanted(req: ExecRequest): { value: string } | { failure: ExecFailure } {
  return req.act.option !== undefined ? { value: req.act.option } : takeValue(req);
}

/** Take the value out of the request (one owner: the caller's local), checking the TTL. */
function takeValue(req: ExecRequest): { value: string } | { failure: ExecFailure } {
  const value = req.value;
  req.value = undefined;
  if (value === undefined) return { failure: "invalid_act" };
  if (req.deadline === undefined || Date.now() > req.deadline) return { failure: "value_expired" };
  return { value };
}

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): void {
  // The prototype setter, not `el.value =`: React/Angular wrap the instance setter and would miss the change.
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
    : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype
    : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
}

function fireChange(el: Element): void {
  el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

/** Covered = the hit point at the element centre is not the element, its descendant or one of its labels. */
function isOccluded(el: Element): boolean {
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  if (r.width === 0 || r.height === 0 || x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return true;
  const root = el.getRootNode();
  const hit = (root instanceof ShadowRoot ? root : document).elementFromPoint(x, y);
  if (!hit) return true;
  if (hit === el || el.contains(hit)) return false;
  // Styled checkbox/radio: a visible label over an opacity:0 input (A-27).
  const labels = el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement ? el.labels : null;
  return !Array.from(labels ?? []).some((l) => l.contains(hit));
}

/**
 * Backstop for the click guard: the shared label rule on the live text. The snapshot keeps a link's text only
 * when it is in the static set, so `gated` (built from the snapshot) can miss a gate word the page shows.
 */
// shortcut: this live-text backstop applies the shared label rule without page context, so a generic "Proceed" whose label the snapshot hid is not caught by it — upgrade: keep link text of gate pages in the static set, or scan the live DOM with the page rule
function looksLikeGate(el: Element): boolean {
  // Only button text is read; a text input's value is user data and is never looked at.
  const own = el instanceof HTMLInputElement ? (BUTTON_TYPES.has(el.type) ? el.value : "") : (el.textContent ?? "").slice(0, 200);
  const role = el instanceof HTMLAnchorElement ? "link"
    : el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio") ? el.type
    : "button";
  return gateOfControl(role, `${el.getAttribute("aria-label") ?? ""} ${el.getAttribute("title") ?? ""} ${own}`) !== undefined;
}

const INTERACTIVE = "a[href],button,input,select,textarea,summary,label,[role],[tabindex],[contenteditable]";

/**
 * Where a user's click on `el` lands: the point at its centre and the element drawn there (an icon or a span inside
 * a button), as the browser would pick it. `el` itself when the point is not inside it (a styled input under its
 * label) or when another control sits at the point inside `el` (a button on a link card): the step means `el`.
 */
function aim(el: Element): { target: Element; x: number; y: number } {
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const root = el.getRootNode();
  const hit = (root instanceof ShadowRoot ? root : document).elementFromPoint(x, y);
  if (!hit || !el.contains(hit)) return { target: el, x, y };
  for (let n: Element | null = hit; n && n !== el; n = n.parentElement) if (n.matches(INTERACTIVE)) return { target: el, x, y };
  return { target: hit, x, y };
}

/** One real-looking mouse click on `el` (plan: user-events.ts): pointer and mouse events with the point, then the click. */
function press(el: Element): void {
  const { target, x, y } = aim(el);
  for (const e of pressEvents(x, y)) {
    const init = { ...e.init, view: window };
    const went = target.dispatchEvent(e.pointer ? new PointerEvent(e.type, init) : new MouseEvent(e.type, init));
    // A page that cancels mousedown keeps the focus where it is (menus, suggestion lists): a real click does the same.
    if (e.type === "mousedown" && went && el instanceof HTMLElement) el.focus();
  }
}

function click(el: Element): ExecReply {
  if (looksLikeGate(el)) return fail("gate");
  if ((el as HTMLButtonElement).disabled) return fail("no_match");
  press(el);
  return OK;
}

/**
 * TYPE into a rich text box (`contenteditable`, role=textbox: a mail body, WhatsApp's Lexical message box). The caret
 * goes into the box (all its text selected, so the value replaces it), then the value goes in by the ways of
 * `nextEditableWay`: the editing command first, so the page's editor sees a real input. The DOM is not read back
 * here: an editor such as Lexical shows the text only after its own update (a microtask later).
 */
function typeEditable(el: HTMLElement, req: ExecRequest): ExecReply {
  if (el.getAttribute("aria-disabled") === "true" || el.getAttribute("aria-readonly") === "true") return fail("no_match");
  const v = takeValue(req);
  if ("failure" in v) return fail(v.failure);
  el.focus();
  const sel = getSelection();
  const range = document.createRange();
  if (editableCaret((el.textContent ?? "").trim().length > 0) === "select_all") range.selectNodeContents(el);
  else {
    // The empty line: the innermost last block (<p> of <p><br></p>), caret at its start.
    let line: Element = el;
    while (line.lastElementChild && line.lastElementChild.tagName !== "BR") line = line.lastElementChild;
    range.setStart(line, 0);
    range.collapse(true);
  }
  sel?.removeAllRanges();
  sel?.addRange(range);
  const init = { bubbles: true, composed: true, inputType: "insertText", data: v.value };
  for (let way = nextEditableWay(undefined, false); way; ) {
    let took = false;
    if (way === "exec_command") {
      try { took = document.execCommand("insertText", false, v.value); } catch { took = false; }
    } else if (way === "before_input") {
      took = !el.dispatchEvent(new InputEvent("beforeinput", { ...init, cancelable: true }));
    } else {
      const at = sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).commonAncestorContainer) ? sel.getRangeAt(0) : range;
      at.deleteContents();
      at.insertNode(document.createTextNode(v.value));
      el.dispatchEvent(new InputEvent("input", init));
      took = true;
    }
    way = nextEditableWay(way, took);
  }
  v.value = "";
  init.data = "";
  sel?.removeAllRanges();
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.blur();
  return OK;
}

function type(el: Element, req: ExecRequest): ExecReply {
  if (el instanceof HTMLInputElement && el.type === "password") return fail("gate");
  if (el instanceof HTMLElement && el.isContentEditable && !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return typeEditable(el, req);
  if (!(el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && TEXT_TYPES.has(el.type)))) return fail("no_match");
  if (el.disabled || el.readOnly) return fail("no_match");
  const v = takeValue(req);
  if ("failure" in v) return fail(v.failure);
  el.focus();
  el.select(); // the new text replaces what is there, as when a user selects all and types
  for (const s of typeSteps(v.value)) {
    if ("set" in s) setNativeValue(el, v.value);
    else el.dispatchEvent(s.kind === "key" ? new KeyboardEvent(s.type, s.init) : new InputEvent(s.type, s.init));
  }
  v.value = "";
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.blur(); // portals often validate on blur
  return OK;
}

function select(el: Element, req: ExecRequest): ExecReply | Promise<ExecReply> {
  if (!(el instanceof HTMLSelectElement)) return ARIA_LIST.has(roleOf(el)) ? ariaSelect(el, req) : fail("no_match");
  if (el.disabled) return fail("no_match");
  const byOption = req.act.option !== undefined;
  const v = wanted(req);
  if ("failure" in v) return fail(v.failure);
  let want = byOption ? squash(v.value) : v.value.trim();
  v.value = "";
  const opt = Array.from(el.options).find((o) =>
    byOption ? squash(o.label) === want || squash(o.text) === want : o.value === want || o.label.trim() === want || o.text.trim() === want,
  );
  if (!opt || opt.disabled) {
    want = "";
    return fail("no_match");
  }
  want = "";
  el.focus();
  setNativeValue(el, opt.value);
  fireChange(el);
  el.blur();
  return OK;
}

// ARIA combobox / listbox (custom dropdowns): open it, click the role=option whose label is the value, then
// check the widget took it. The value and the option labels are compared here only; nothing of either leaves the page.
const ARIA_LIST = new Set(["combobox", "listbox"]);
const OPEN_MS = 1500;
const PICK_MS = 1000;
const roleOf = (el: Element) => (el.getAttribute("role") ?? "").trim().split(/\s+/)[0] ?? "";
const squash = (s: string) => s.replace(/[\s\u200b]+/g, " ").trim().toLowerCase();
const shown = (el: Element) => (el.checkVisibility?.() ?? el.getClientRects().length > 0);
const optionLabel = (o: Element) => squash(o.getAttribute("aria-label") || o.textContent || "");

/** The listboxes this widget owns: itself (listbox), its descendants, and those it names in aria-controls / aria-owns. */
function listboxes(el: Element): Element[] {
  if (roleOf(el) === "listbox") return [el];
  const root = el.getRootNode() as Document | ShadowRoot;
  const ids = `${el.getAttribute("aria-controls") ?? ""} ${el.getAttribute("aria-owns") ?? ""}`.split(/\s+/).filter(Boolean);
  const named = ids.map((id) => root.getElementById?.(id) ?? document.getElementById(id)).filter((x): x is HTMLElement => x !== null);
  return [...named, ...Array.from(el.querySelectorAll("[role=listbox]"))];
}

/** Visible options of the widget. A popup with no aria link to its combobox counts when it is the only listbox shown. */
function visibleOptions(el: Element): Element[] {
  let lists = listboxes(el);
  if (lists.length === 0) {
    const open = Array.from(document.querySelectorAll("[role=listbox]")).filter(shown);
    lists = open.length === 1 ? open : [];
  }
  return lists.flatMap((l) => Array.from(l.querySelectorAll("[role=option]"))).filter(shown);
}

const until = async (ok: () => boolean, ms: number): Promise<boolean> => {
  for (const end = Date.now() + ms; !ok(); await new Promise((r) => setTimeout(r, 50))) if (Date.now() > end) return false;
  return true;
};

/** Text the widget shows, without its popup (the chosen option of a select-only combobox). */
function widgetText(el: Element): string {
  if (el instanceof HTMLInputElement) return squash(el.value);
  const copy = el.cloneNode(true) as Element;
  for (const p of Array.from(copy.querySelectorAll("[role=listbox],[role=option]"))) p.remove();
  return squash(copy.textContent ?? "");
}

async function ariaSelect(el: Element, req: ExecRequest): Promise<ExecReply> {
  if (el.getAttribute("aria-disabled") === "true" || el.getAttribute("aria-readonly") === "true") return fail("no_match");
  const v = wanted(req);
  if ("failure" in v) return fail(v.failure);
  let want = squash(v.value);
  v.value = "";
  if (!want) return fail("no_match");
  try {
    let opts = visibleOptions(el);
    if (opts.length === 0) {
      press(el); // open the popup
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", code: "ArrowDown", bubbles: true, composed: true }));
      await until(() => (opts = visibleOptions(el)).length > 0, OPEN_MS);
    }
    const pick = opts.find((o) => optionLabel(o) === want || o.getAttribute("data-value") === want);
    if (!pick || pick.getAttribute("aria-disabled") === "true") {
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, composed: true }));
      return fail("no_match");
    }
    const label = optionLabel(pick);
    pick.scrollIntoView({ block: "nearest", behavior: "instant" });
    press(pick);
    // Took it: the option is marked selected, or the widget now shows its label (popups often unmount on pick).
    const took = await until(
      () => (pick.isConnected && pick.getAttribute("aria-selected") === "true") || widgetText(el).includes(label),
      PICK_MS,
    );
    return took ? OK : fail("no_match");
  } finally {
    want = "";
  }
}

function upload(el: Element, req: ExecRequest): ExecReply {
  if (!(el instanceof HTMLInputElement) || el.type !== "file" || el.disabled) return fail("no_match");
  const file = req.file;
  req.file = undefined;
  if (!file) return fail("file_unavailable");
  const bin = atob(file.b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  const dt = new DataTransfer();
  dt.items.add(new File([bytes], file.name, { type: file.mime }));
  el.files = dt.files;
  fireChange(el);
  return OK;
}

function exec(req: ExecRequest): ExecReply | Promise<ExecReply> {
  const { act } = req;
  if (act.op === OP.SCROLL && act.target_id === undefined) {
    window.scrollBy({ top: Math.round(innerHeight * 0.8), behavior: "instant" });
    return OK;
  }
  if (act.target_id === undefined) return fail("invalid_act"); // WAIT runs in the worker; DONE/BLOCKED never reach the page
  // Freshness: act only on refs of the snapshot the server saw.
  if (req.epoch !== epoch) return fail("stale_target");
  const el = refs[act.target_id];
  if (!el?.isConnected) return fail("stale_target");
  markActed(el); // the next snapshot reports this element's new id (`acted_id`) for the expect check
  el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  if (act.op === OP.SCROLL) return OK;
  // R1: a gate control of this snapshot (shared rules: secret field, captcha / OTP box, login field, gate button).
  if (gated.has(act.target_id)) {
    hideGhost();
    return fail("gate");
  }
  // Loop 8.7: the ghost cursor glides to the target (box only; never onto a gate control, R4).
  const gate = (act.op === OP.CLICK && looksLikeGate(el)) || (el instanceof HTMLInputElement && el.type === "password");
  ghostTo(el, gate);
  // Setting input.files needs no pointer, and file inputs are often hidden under a styled button.
  if (act.op === OP.UPLOAD) return upload(el, req);
  if (isOccluded(el)) return fail("occluded");
  if (act.op === OP.CLICK) return click(el);
  if (act.op === OP.TYPE) return type(el, req);
  if (act.op === OP.SELECT) return select(el, req);
  return fail("invalid_act");
}

/** Runtime message handler for `{type:"do"}` from the service worker. Other messages are ignored. */
export function onExecuteMessage(
  msg: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: (r: ExecReply) => void,
): boolean {
  if (sender.id !== chrome.runtime.id || sender.tab) return false; // only our own service worker
  if (typeof msg !== "object" || msg === null || (msg as { type?: unknown }).type !== "do") return false;
  const parsed = zExecRequest.safeParse(msg);
  // Drop the value and bytes from the incoming message: from here on only `req` holds them, until use.
  delete (msg as { value?: unknown }).value;
  delete (msg as { file?: unknown }).file;
  if (!parsed.success) {
    sendResponse(fail("invalid_act"));
    return false;
  }
  const req = parsed.data;
  let reply: ExecReply | Promise<ExecReply>;
  try {
    armSettle(); // watch the DOM from the moment of the act: the snapshot after it waits for the page to go quiet
    reply = exec(req); // an ARIA select takes the value out of `req` before its first await
  } catch {
    reply = fail("exec_error"); // no error text: it could quote page content
  } finally {
    req.value = undefined;
    req.file = undefined;
  }
  if (!(reply instanceof Promise)) {
    sendResponse(reply);
    return false;
  }
  void reply.catch(() => fail("exec_error")).then(sendResponse);
  return true; // async reply
}
