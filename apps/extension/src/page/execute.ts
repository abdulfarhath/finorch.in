// B5.4 executor in the page (docs/04 §4, docs/03 swap-in). Runs one act from the service worker on the live
// element of the snapshot the server acted on. Replies `{ok:true}` or `{ok:false, failure}`: never page text.
// The real value (TYPE / SELECT) and file bytes (UPLOAD) are used once and dropped: taken out of the request
// into a local variable at typing time, overwritten right after, never stored or logged (R2, docs/11 §2).
import { z } from "zod";
import { INPUT_TEXT_TYPES, mayPressEnterOn, zRunAct } from "@orchesh/shared";
import { gateOfControl, gateOfFacts } from "./gates.ts";
import { ghostTo, hideGhost } from "./ghost-cursor.ts";
import { armSettle, markAct, noteChange, pageIdle } from "./settle.ts";
import { epoch, gated, markActed, refs } from "./snapshot.ts";
import { type ClickWay, type PageMark, SELF_FOCUS, abortedClick, aimTarget, clickWays, focusedTextBox, loginFilledHere, mayApprovedClick, mayFillSecretHere, mayRetry, pageReacted } from "./click-check.ts";
import { stepAbort } from "./abort.ts";
import { choose, isChoiceItem, isOpener } from "./choose.ts";
import { cdpAsk, cdpAvailable } from "./cdp-client.ts";
import { editableCaret, keyEvents, nextEditableWay, pressEvents, splitPress, boxText, typedOk, typeSteps, type PressEvent } from "./user-events.ts";

const OP = { CLICK: "CLICK", TYPE: "TYPE", SELECT: "SELECT", UPLOAD: "UPLOAD", SCROLL: "SCROLL", DRAG: "DRAG" } as const;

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
  // D-click2: a CLICK was dispatched in every allowed way (click-check.ts `clickWays`) and the page did not react.
  // Same meaning as the server's D-121 "no effect" (`clickEffect` none): a failed try, the snapshot follows.
  "no_effect",
  // Owner 6 Dec 2026: a TYPE whose text is not in the box when read back (rich editor that ignored every way).
  "not_typed",
  // M12 J6: the user steered or said stop (`abort_step`): the act stopped at its next wait. No snapshot follows.
  "aborted",
  // D-rev20: a pinned run's tab is closed (or the tab id now shows another site): nothing ran, no other tab was used.
  // The server holds the run ("the tab closed"). No snapshot follows.
  "tab_gone",
]);
export type ExecFailure = z.infer<typeof zExecFailure>;
/** `way`: how a CLICK took effect (F2, for logs only; the worker does not forward it). */
type ExecReply = { ok: true; way?: ClickWay | "late" | "focused"; cdp?: string } | { ok: false; failure: ExecFailure };

/** Worker -> content script. `file.b64` because runtime messages are JSON (no ArrayBuffer). */
const zExecRequest = z.strictObject({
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

/** M12 J6: the act in flight; `abort_step` (worker message `{type:"abort"}`) cuts its waits and retry ways. */
const inFlight = stepAbort();
/** A wait of the click's effect check that ends early when the page leaves or the step is aborted. */
const waitOr = (leave: { wait: (ms: number) => Promise<void> }, ms: number) => Promise.race([leave.wait(ms), inFlight.wait(ms)]);
const REACT_POLL_MS = 60; // B3: how often a click's effect look checks the page while it waits
/**
 * Wait up to `ms`, but return at once when the page leaves, the step is stopped, or `reacted()` is true on two polls in
 * a row (a tooltip or typing dot that comes and goes is not a reaction). The caller makes `reacted` cheap: it runs
 * every REACT_POLL_MS.
 */
export async function waitReaction(leave: { left: () => boolean; wait: (ms: number) => Promise<void> }, ms: number, reacted: () => boolean): Promise<void> {
  let hits = 0;
  for (const end = Date.now() + ms; Date.now() < end; ) {
    await waitOr(leave, Math.min(REACT_POLL_MS, end - Date.now()));
    if (leave.left() || inFlight.aborted) return;
    hits = reacted() ? hits + 1 : 0;
    if (hits >= 2) return;
  }
}

/** The cheap look for the poll: URL and node count only (no text read, no selector scans). Focus, state flags and the rest are judged by the full markPage at the end of the wait. */
export const quickReacted = (before: { href: string; nodes: number }) => () => location.href !== before.href || document.getElementsByTagName("*").length !== before.nodes;

const OK: ExecReply = { ok: true };
const fail = (failure: ExecFailure): ExecReply => ({ ok: false, failure });

const TEXT_TYPES = INPUT_TEXT_TYPES; // one list with the server's Enter check (@orchesh/shared page-rules)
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
  // D-core3-a1-1: the shared structural rule (packages/snapshot gateOfFacts, the same as the server scan). Only a real
  // control (button, submit input, role button / menuitem / tab, a link) is judged, by each OWN short label alone:
  // aria-label, title, a button input's value, a button's own text. A heading, list row, card or media title never is.
  // A text input's value is user data and is never looked at.
  const input = el instanceof HTMLInputElement;
  const own = input ? (BUTTON_TYPES.has(el.type) ? el.value : "") : (el.textContent ?? "").slice(0, 200);
  return gateOfFacts({
    tag: el.tagName, type: input ? el.type : null, role: el.getAttribute("role"),
    labels: [el.getAttribute("aria-label"), el.getAttribute("title"), own],
    nested: !input && el.querySelector(NESTED_SEL) !== null, // text that comes from a wrapped heading / image is content
  }) !== undefined;
}

const NESTED_SEL = "h1,h2,h3,h4,h5,h6,img,picture,video,li";
const CONTROL_SEL = "button,input[type=submit],input[type=button],input[type=image],[role=button],[role=tab],[role=link],a[href]";
/**
 * A row wrapper (list item, card, div) around a gate control: judged by what it holds, never by its own text. The row's
 * own aria-label / title count only as a control name (a row named like a button).
 */
function rowHoldsGate(row: Element): boolean {
  if (gateOfControl("button", `${row.getAttribute("aria-label") ?? ""} ${row.getAttribute("title") ?? ""}`.trim(), false, true) !== undefined) return true;
  return Array.from(row.querySelectorAll(CONTROL_SEL)).slice(0, 30).some((c) => looksLikeGate(c));
}

const INTERACTIVE = "a[href],button,input,select,textarea,summary,label,[role],[tabindex],[contenteditable]";

/**
 * Where a user's click on `el` lands: the point at its centre and the element drawn there (F1, click-check.ts
 * `aimTarget`): the deepest element at the point, so the events bubble through every handler between it and `el`.
 */
function aim(el: Element): { target: Element; hit: Element | null; usedHit: boolean; x: number; y: number } {
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const root = el.getRootNode();
  const hit = (root instanceof ShadowRoot ? root : document).elementFromPoint(x, y);
  const { target, usedHit } = aimTarget<Element>(el, hit);
  return { target, hit, usedHit, x, y };
}

function dispatchPress(target: Element, el: Element, events: PressEvent[]): void {
  for (const e of events) {
    const init = { ...e.init, view: window };
    const went = target.dispatchEvent(e.pointer ? new PointerEvent(e.type, init) : new MouseEvent(e.type, init));
    // A page that cancels mousedown keeps the focus where it is (menus, suggestion lists): a real click does the same.
    if (e.type === "mousedown" && went && el instanceof HTMLElement) el.focus();
  }
}

/** One real-looking mouse click on `el` (plan: user-events.ts): pointer and mouse events with the point, then the click. */
function press(el: Element): void {
  const { target, x, y } = aim(el);
  dispatchPress(target, el, pressEvents(x, y));
}

// ── F2: the click's effect check ────────────────────────────────────────────────────────────────────────────
const HOVER_MS = 50; // a page's hover state (React onMouseEnter) is drawn before the "before" mark
const EFFECT_MS = 400; // the look after each way
const LATE_MS = 600; // one last look before `no_effect`: a slow page that reacted after all
// C3 review: these stay fixed on purpose: ending them early on an "idle" page presses a debounced handler twice (Review 6 Dec).
const STATE_SEL = '[aria-selected="true"],[aria-current]:not([aria-current="false"]),[aria-expanded],[aria-pressed],[aria-checked],input:checked,option:checked';
const EDITABLE_SEL = '[contenteditable]:not([contenteditable="false"])';
const TEXT_BOX_SEL = `input:not([type=button]):not([type=submit]):not([type=reset]):not([type=image]):not([type=checkbox]):not([type=radio]),textarea,${EDITABLE_SEL},[role=textbox]`;

const markIds = new WeakMap<Element, number>();
let nextMarkId = 1;
const markId = (e: Element): number => {
  let id = markIds.get(e);
  if (id === undefined) markIds.set(e, (id = nextMarkId++));
  return id;
};

/** The focused element, inside open shadow roots too. */
function deepActive(): Element | null {
  let a: Element | null = document.activeElement;
  while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
  return a;
}

/** The page mark (click-check.ts `PageMark`): counts, ids and state flags only; no text, no value. */
function markPage(self: Element[], root: Node): PageMark {
  const scopes: (Document | ShadowRoot)[] = root instanceof ShadowRoot ? [document, root] : [document];
  const all = (sel: string) => scopes.flatMap((s) => Array.from(s.querySelectorAll(sel)));
  const act = deepActive();
  const focus = !act || act === document.body ? 0 : self.some((s) => s === act || s.contains(act)) ? SELF_FOCUS : markId(act);
  const states = all(STATE_SEL).map((e) => {
    const a = (n: string) => e.getAttribute(n) ?? "";
    const checked = e instanceof HTMLInputElement || e instanceof HTMLOptionElement ? String(e instanceof HTMLInputElement ? e.checked : e.selected) : "";
    return `${markId(e)}:${a("aria-selected")}|${a("aria-current")}|${a("aria-expanded")}|${a("aria-pressed")}|${a("aria-checked")}|${checked}`;
  });
  return {
    href: location.href,
    focus,
    controls: all(INTERACTIVE).length,
    states: states.join(","),
    editables: all(EDITABLE_SEL).length,
    nodes: document.getElementsByTagName("*").length,
    text: document.body?.textContent?.length ?? 0,
    busy: all('[aria-busy="true"],:disabled,[aria-disabled="true"]').length,
  };
}

/** Watches for the page starting to leave (a link, a form, `location =`): the click worked, reply before the unload. */
function watchLeave(): { left: () => boolean; stop: () => void; wait: (ms: number) => Promise<void> } {
  let gone = false;
  let wake: (() => void) | undefined;
  const on = () => {
    gone = true;
    wake?.();
  };
  const nav = (globalThis as { navigation?: EventTarget }).navigation;
  nav?.addEventListener("navigate", on);
  addEventListener("beforeunload", on);
  addEventListener("pagehide", on);
  return {
    left: () => gone,
    stop: () => {
      nav?.removeEventListener("navigate", on);
      removeEventListener("beforeunload", on);
      removeEventListener("pagehide", on);
    },
    wait: (ms) => (gone ? Promise.resolve() : new Promise<void>((r) => {
      const t = setTimeout(r, ms);
      wake = () => {
        clearTimeout(t);
        r();
      };
    })),
  };
}

/** The row the Enter goes to: the nearest [tabindex] from the point up to `el`, else `el`'s own or nearest one. */
function keyRow(el: Element, hit: Element | null): HTMLElement | null {
  for (let n = hit && el.contains(hit) ? hit : null; n; n = n === el ? null : n.parentElement)
    if (n.hasAttribute("tabindex") && n instanceof HTMLElement) return n;
  const near = el.closest("[tabindex]");
  return near instanceof HTMLElement ? near : el instanceof HTMLElement ? el : null;
}

/** The label of `el` the point is on (a styled checkbox under its label), as the other target when F1 used `el`. */
function labelAt(el: Element, hit: Element | null): Element | undefined {
  if (!hit || el.contains(hit)) return undefined;
  const labels = el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement ? el.labels : null;
  return Array.from(labels ?? []).find((l) => l.contains(hit)) ? hit : undefined;
}

const GUARD_SEL = "form, dialog, [role=dialog], [role=alertdialog]";

function retryInfo(el: Element, row: Element | null): Parameters<typeof mayRetry>[0] {
  const rowName = row && row !== el ? `${row.getAttribute("aria-label") ?? ""} ${row.getAttribute("title") ?? ""}` : "";
  const guarded = [el, row].some((n) => !!n && !!n.closest(GUARD_SEL)) || (!!row && row !== el && rowHoldsGate(row));
  const own = el instanceof HTMLInputElement ? (["submit", "button", "reset", "image"].includes(el.type) ? el.value : "") : (el.textContent ?? "").slice(0, 200);
  const isBox = (n: Element | null) => !!n && (n.matches(TEXT_BOX_SEL) || !!n.closest(TEXT_BOX_SEL) || !!n.querySelector(TEXT_BOX_SEL));
  return {
    tag: el.tagName,
    type: el instanceof HTMLButtonElement || el instanceof HTMLInputElement ? el.type : null,
    role: roleOf(el),
    name: `${el.getAttribute("aria-label") ?? ""} ${el.getAttribute("title") ?? ""} ${own} ${rowName}`,
    inForm: el instanceof HTMLButtonElement && el.form !== null,
    editable: isBox(el) || isBox(row),
    guarded,
  };
}

/**
 * CLICK with an effect check (F2, D-click2). Each way: mark the page, act, look again after EFFECT_MS. The first
 * way the page reacts to is the reply's `way`. No reaction to any way, nor in one last look: `no_effect`.
 */
export async function click(el: Element): Promise<ExecReply> {
  cdpNote = undefined;
  const r = await clickWays_(el);
  return r.ok && cdpNote ? { ...r, cdp: cdpNote } : r;
}

/** CORE3-B1: how the last click's trusted input went ("used", or "fallback:<reason>"), for the reply's logs only. */
let cdpNote: string | undefined;

/** B1: the worker sent no command (so a synthetic way cannot double it). `error` = a command may have landed: never fall back. */
const noCommandSent = (r: { ok: boolean; reason?: string }): boolean => r.ok === false && (r.reason === "no_attach" || r.reason === "refused" || r.reason === "no_api" || r.reason === "frame");

/** B1: the element at the point is the target or inside it, so a real click lands on it (else synthetic, reported). */
const landsOn = (el: Element, hit: Element | null): boolean => !!hit && (hit === el || el.contains(hit));

/** Inputs whose click must open something (a list, a picker) or that take no text: a focus alone is not the click's effect. */
const NOT_A_PLAIN_BOX = '[readonly],[aria-readonly="true"],[role=combobox],[aria-haspopup]:not([aria-haspopup="false"]),[aria-expanded]';

/**
 * Review 9 Dec: the focused element is a plain text box AND it is what the click was on (the target itself, inside it,
 * or its label), and the click point landed on it. Never through the row: a row holding a message box would make a
 * click on the row look done. Exported for the unit test.
 */
export function clickedFocusedBox(el: Element, act: Element | null, hit: Element | null): boolean {
  if (!act || !act.matches(TEXT_BOX_SEL) || act.matches(NOT_A_PLAIN_BOX) || act.closest("[role=combobox]")) return false;
  const labelOfAct = el.tagName === "LABEL" && Array.from((act as HTMLInputElement).labels ?? []).includes(el as HTMLLabelElement);
  const own = act === el || (el.matches(TEXT_BOX_SEL) && el.contains(act)) || labelOfAct;
  return own && landsOn(el, hit);
}

async function clickWays_(el: Element): Promise<ExecReply> {
  if (looksLikeGate(el)) return fail("gate");
  if ((el as HTMLButtonElement).disabled) return fail("no_match");
  const a = aim(el);
  const row = keyRow(el, a.hit);
  const other = a.usedHit ? el : labelAt(el, a.hit);
  const space = [el, row].some((n) => n && (roleOf(n) === "button" || roleOf(n) === "checkbox"));
  const ways = clickWays({ retry: mayRetry(retryInfo(el, row)), otherTarget: other !== undefined, space });
  const self = [el, ...(row ? [row] : [])];
  const root = el.getRootNode();
  const leave = watchLeave();
  try {
    let first: PageMark | undefined;
    let pressed: ClickWay | undefined; // J6 (D-rev12): the last way that pressed: a stop after it is no `aborted`
    for (const way of ways) {
      let before: PageMark;
      if (way === "pointer" || way === "other_target") {
        const target = way === "pointer" ? a.target : other!;
        const { hover, press: down } = splitPress(pressEvents(a.x, a.y));
        // B1: the pointer way goes through CDP (trusted) when the point is on the target; else synthetic, noted.
        let trusted = false;
        if (way === "pointer" && cdpAvailable()) {
          if (!landsOn(el, a.hit)) cdpNote = "fallback:target_mismatch";
          else {
            const m = await cdpAsk({ op: "move", x: a.x, y: a.y });
            if (!m.ok && m.reason === "held") return fail("gate"); // R1: never fall back to synthetic while a gate is held
            trusted = m.ok;
            if (!m.ok) cdpNote = `fallback:${m.reason}`;
          }
        }
        if (!trusted) dispatchPress(target, el, hover);
        await waitOr(leave, HOVER_MS);
        if (inFlight.aborted) return abortedClick(pressed);
        if (leave.left()) return { ok: true, way };
        before = markPage(self, root);
        if (trusted) {
          const p = await cdpAsk({ op: "press", x: a.x, y: a.y });
          if (p.ok) cdpNote = "used";
          else {
            if (p.reason === "held") return fail("gate");
            if (noCommandSent(p)) {
              cdpNote = `fallback:${p.reason}`;
              dispatchPress(target, el, down);
            } else {
              // The press may have landed: STOP the ways (no other_target, no Enter / Space either); the next snapshot decides.
              cdpNote = "error:press";
              return { ok: true, way };
            }
          }
        } else dispatchPress(target, el, down);
      } else {
        before = markPage(self, root);
        if (!row?.isConnected) continue;
        row.focus();
        // Never Enter in a message box: the focus went into one (the row put it there), so stop here.
        const at = deepActive();
        if (at && at.matches(TEXT_BOX_SEL)) break;
        for (const k of keyEvents(way === "enter_key" ? "Enter" : " ")) row.dispatchEvent(new KeyboardEvent(k.type, k.init));
      }
      first ??= before;
      pressed = way;
      // Review 6 Dec: the first way gets the long look (EFFECT_MS + LATE_MS), so a slow page that reacts after a
      // network call is not pressed a second time.
      // B3: the look ends the moment the page reacts (the bound is the old fixed wait, kept for a slow page).
      await waitReaction(leave, way === "pointer" ? EFFECT_MS + LATE_MS : EFFECT_MS, quickReacted(before));
      if (leave.left() || pageReacted(before, markPage(self, root))) return { ok: true, way };
      if (inFlight.aborted) return abortedClick(pressed); // J6: no next way after the user's stop; it was pressed
      if (!el.isConnected) return { ok: true, way }; // the clicked element left the page: it did something
    }
    await waitOr(leave, LATE_MS);
    if (inFlight.aborted) return abortedClick(pressed);
    const last = markPage(self, root);
    if (leave.left() || (first && pageReacted(first, last))) return { ok: true, way: "late" };
    // Owner 9 Dec: a click on a text box that already had focus changes nothing, and that is the right result.
    if (focusedTextBox(last, clickedFocusedBox(el, deepActive(), a.hit))) return { ok: true, way: "focused" };
    return fail("no_effect");
  } finally {
    leave.stop();
  }
}

/** A rich-text editor framework owns this box: never put a raw text node into it (insert_node). */
// Live run 4: CodeMirror 6 (`.cm-content`, an encyclopedia site's syntax-highlighting editor and many code boxes) keeps its own document.
const EDITOR = "[data-lexical-editor],[data-slate-editor],.ProseMirror,.DraftEditor-root,.ql-editor,.ck-editor__editable,.cm-content";
/** Wait for the editor's own update (Lexical renders a microtask / frame later). */
const SETTLE_TEXT_MAX_MS = 120;
/** C3: the editor's own update (a microtask / frame later): ends when the DOM was quiet for 40 ms, at most SETTLE_TEXT_MAX_MS (was a fixed 120). */
const settleText = async (): Promise<void> => {
  const t0 = performance.now();
  await new Promise<void>((r) => setTimeout(r, 40));
  while (performance.now() - t0 < SETTLE_TEXT_MAX_MS && !pageIdle(40)) await new Promise<void>((r) => setTimeout(r, 20));
};

/**
 * TYPE into a rich text box (`contenteditable`, role=textbox: a mail body, a chat app's Lexical message box). The caret
 * goes into the box (all its text selected, so the value replaces it), then the value goes in by the ways of
 * `nextEditableWay`. Owner 6 Dec 2026 ("it said typed, nothing was there"): after each way the box is READ BACK here
 * (the value never leaves the content script); a way counts only when the text shows. No way: `not_typed`. No blur:
 * the editor's re-render on blur could drop the acted element and with it the check.
 */
async function typeEditable(el: HTMLElement, req: ExecRequest): Promise<ExecReply> {
  if (el.getAttribute("aria-disabled") === "true" || el.getAttribute("aria-readonly") === "true") return fail("no_match");
  const v = takeValue(req);
  if ("failure" in v) return fail(v.failure);
  const editor = !!el.closest(EDITOR) || !!el.querySelector(EDITOR);
  const before = boxText(el); // local only: tells old text left behind from text the page added
  const sel = getSelection();
  const caret = () => {
    el.focus();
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
    return range;
  };
  const init = { bubbles: true, composed: true, inputType: "insertText", data: v.value };
  let took = false;
  let sentText = false; // B1: the trusted insert errored after it was sent: it may land late, so no synthetic way
  try {
    // B1: trusted text first (the worker's Input.insertText), read back like every other way.
    if (cdpAvailable()) {
      caret();
      const r = await cdpAsk({ op: "text", text: v.value });
      if (!r.ok && r.reason === "held") return fail("gate");
      await settleText();
      sentText = !r.ok && !noCommandSent(r);
      took = (r.ok || sentText) && el.isConnected && typedOk(boxText(el), v.value, before);
    }
    for (let way = took || sentText ? undefined : nextEditableWay(undefined, false, editor); way; way = nextEditableWay(way, took, editor)) {
      const range = caret();
      if (way === "exec_command") {
        try { document.execCommand("insertText", false, v.value); } catch { /* next way */ }
      } else if (way === "paste") {
        const dt = new DataTransfer();
        dt.setData("text/plain", v.value);
        el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true, composed: true }));
      } else if (way === "before_input") {
        el.dispatchEvent(new InputEvent("beforeinput", { ...init, cancelable: true }));
      } else {
        const at = sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).commonAncestorContainer) ? sel.getRangeAt(0) : range;
        at.deleteContents();
        at.insertNode(document.createTextNode(v.value));
        el.dispatchEvent(new InputEvent("input", init));
      }
      await settleText();
      took = el.isConnected && typedOk(boxText(el), v.value, before);
    }
  } finally {
    v.value = "";
    init.data = "";
  }
  if (!took) return fail("not_typed");
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return OK;
}

/**
 * CORE3-A2: Enter after a typed search. Never in a message box, a textarea or a rich editor (Enter there sends, D-108)
 * and never in a form that holds a password box (a login form: R4 / D-cc1). The key goes to the box first (pages with
 * their own handler, a video site); when the page did not take it, the form is submitted the way Enter in a field does.
 */
export function mayPressEnter(el: Element): boolean {
  const input = el instanceof HTMLInputElement;
  return mayPressEnterOn({ isInput: input, type: input ? el.type : "", formHasPassword: input && !!el.form?.querySelector('input[type="password"]') });
}

async function pressEnter(el: HTMLInputElement): Promise<"done" | "gate"> {
  el.focus();
  // B1: a trusted Enter submits the form natively (implicit submission): no requestSubmit after it.
  const key = cdpAvailable() ? await cdpAsk({ op: "enter" }) : undefined;
  if (key && !key.ok && key.reason === "held") return "gate"; // R1: no Enter was pressed, and no synthetic one either
  if (key && (key.ok || !noCommandSent(key))) {
    // ok, or 'error' (the Enter may have landed): never a synthetic Enter / requestSubmit after it; the next snapshot decides
    await new Promise<void>((r) => setTimeout(r, 120));
    return "done";
  }
  let handled = false;
  for (const k of keyEvents("Enter")) {
    const ev = new KeyboardEvent(k.type, k.init);
    el.dispatchEvent(ev);
    if (ev.defaultPrevented) handled = true;
  }
  if (!handled && el.form?.isConnected) el.form.requestSubmit();
  await new Promise<void>((r) => setTimeout(r, 120));
  return "done";
}

/** Exported for the unit test of the Enter path (execute-enter.test.ts). */
export function type(el: Element, req: ExecRequest): ExecReply | Promise<ExecReply> {
  if (el instanceof HTMLInputElement && el.type === "password") return fail("gate");
  // Live run 4: a box the page marks read-only takes no text (the snapshot shows it as disabled): nothing is typed.
  if (el.getAttribute("aria-readonly") === "true" && !(el instanceof HTMLInputElement)) return fail("no_match");
  if (el instanceof HTMLElement && el.isContentEditable && !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return typeEditable(el, req);
  if (!(el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && TEXT_TYPES.has(el.type)))) return fail("no_match");
  if (el.disabled || el.readOnly) return fail("no_match");
  const v = takeValue(req);
  if ("failure" in v) return fail(v.failure);
  const before = el.value; // local only: tells old text left behind from text the page added
  el.focus();
  el.select(); // the new text replaces what is there, as when a user selects all and types
  if (cdpAvailable() && !SET_ONLY_TYPES.has(el.type)) return typeTrusted(el, req, v, before);
  return finishType(el, req, v, typeSynthetic(el, v, before));
}

/** Boxes Chrome does not fill through Input.insertText (pickers, spinners): the synthetic native-value setter only. */
const SET_ONLY_TYPES = new Set(["number", "date", "month", "time", "datetime-local"]);

const readBack = (el: HTMLInputElement | HTMLTextAreaElement, value: string, before: string): boolean =>
  typedOk(el.value, value, before) || el.type === "number" || el.type.startsWith("date") || el.type === "month" || el.type === "time";

function typeSynthetic(el: HTMLInputElement | HTMLTextAreaElement, v: { value: string }, before: string): boolean {
  for (const s of typeSteps(v.value)) {
    if ("set" in s) setNativeValue(el, v.value);
    else el.dispatchEvent(s.kind === "key" ? new KeyboardEvent(s.type, s.init) : new InputEvent(s.type, s.init));
  }
  // Owner 6 Dec 2026: read back (a controlled field can put its old value back); the value stays in this script.
  return readBack(el, v.value, before);
}

/** B1: Input.insertText through the worker (trusted), read back; a refusal or a miss falls back to the synthetic way. */
async function typeTrusted(el: HTMLInputElement | HTMLTextAreaElement, req: ExecRequest, v: { value: string }, before: string): Promise<ExecReply> {
  const r = await cdpAsk({ op: "text", text: v.value });
  if (!r.ok && r.reason === "held") {
    v.value = "";
    return fail("gate");
  }
  const sent = r.ok || !noCommandSent(r); // 'error': the insert may land late, so no synthetic set; the read-back decides
  let took = sent && typedOk(el.value, v.value, before); // a real read-back: the value is there and the old text is gone
  if (!took && r.ok && el.value !== "") {
    // The box kept old text and the new text was added (or the selection was lost): select all and replace once more.
    el.focus();
    el.select();
    const again = await cdpAsk({ op: "text", text: v.value });
    if (!again.ok && again.reason === "held") {
      v.value = "";
      return fail("gate");
    }
    took = typedOk(el.value, v.value, before);
  }
  return finishType(el, req, v, took || (!sent && typeSynthetic(el, v, before)));
}

function finishType(el: HTMLInputElement | HTMLTextAreaElement, req: ExecRequest, v: { value: string }, took: boolean): ExecReply | Promise<ExecReply> {
  v.value = "";
  if (!took) return fail("not_typed");
  el.dispatchEvent(new Event("change", { bubbles: true }));
  if (req.act.submit && el instanceof HTMLInputElement && mayPressEnter(el)) return pressEnter(el).then((r) => (r === "gate" ? fail("gate") : OK)); // CORE3-A2: no blur: the page reads the box
  el.blur(); // portals often validate on blur
  return OK;
}

export function select(el: Element, req: ExecRequest): ExecReply | Promise<ExecReply> {
  if (!(el instanceof HTMLSelectElement)) return ARIA_LIST.has(roleOf(el)) ? ariaSelect(el, req) : chooseItem(el, req);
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

/**
 * D-choices: the server's CHOOSE (a SELECT by value name on anything that is not a native select or an ARIA listbox): a
 * menu opener (button + role=menu), a radio group, a menu item (choose.ts). The value is used here once and dropped.
 */
async function chooseItem(el: Element, req: ExecRequest): Promise<ExecReply> {
  if (!isChoiceItem(el) && !isOpener(el)) return fail("no_match");
  const v = wanted(req);
  if ("failure" in v) return fail(v.failure);
  let want = v.value;
  v.value = "";
  try {
    const r = await choose(el, want, { shown, press, settle: until, isGate: looksLikeGate });
    return r === "ok" ? OK : fail(r === "gate" ? "gate" : "no_match");
  } finally {
    want = "";
  }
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

// ── Live run 4: DRAG (drop the item `target_id` onto the place `to_id`) ───────────────────────────────────────

/** The centre of `el` in the viewport. */
function centre(el: Element): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/** One drag event with the shared DataTransfer (a MouseEvent carrying it where the page has no DragEvent). */
function dragEvent(type: string, dt: DataTransfer | null, p: { x: number; y: number }): Event {
  const init = { bubbles: true, cancelable: type !== "dragleave" && type !== "dragend", composed: true, clientX: p.x, clientY: p.y, view: window };
  if (typeof DragEvent === "function") return new DragEvent(type, { ...init, dataTransfer: dt });
  const e = new MouseEvent(type, init);
  Object.defineProperty(e, "dataTransfer", { value: dt });
  return e;
}

/**
 * What a drop changes, beyond `markPage`: two columns that swap their "A" and "B" keep the page's node count and text
 * length. The item's place (parent and index) and the text of both ends. Text lengths and ids only: no page text kept.
 */
function dropMark(from: Element, to: Element): string {
  const parent = from.parentElement;
  const index = parent ? Array.prototype.indexOf.call(parent.children, from) : -1;
  const said = (e: Element) => `${(e.textContent ?? "").length}:${hashText(e.textContent ?? "")}`;
  return `${from.isConnected}|${parent ? markId(parent) : 0}|${index}|${said(from)}|${said(to)}|${to.childElementCount}`;
}

/** A short hash of a text, so a swap of two equal-length labels is seen without keeping the text. */
function hashText(t: string): number {
  let h = 0;
  for (let i = 0; i < t.length; i += 1) h = (Math.imul(h, 31) + t.charCodeAt(i)) | 0;
  return h;
}

/** HTML5 drag and drop as a user's drag fires it, with one DataTransfer from dragstart to dragend. False: the page refused the drag. */
function html5Drag(from: Element, to: Element, a: { x: number; y: number }, b: { x: number; y: number }): boolean {
  const dt = typeof DataTransfer === "function" ? new DataTransfer() : null;
  if (!from.dispatchEvent(dragEvent("dragstart", dt, a))) return false; // a cancelled dragstart: no drag starts
  from.dispatchEvent(dragEvent("drag", dt, a));
  const entered = !to.dispatchEvent(dragEvent("dragenter", dt, b));
  const over = !to.dispatchEvent(dragEvent("dragover", dt, b));
  // As in a browser: the drop fires only where the page said the place takes it (dragenter / dragover cancelled).
  if (entered || over) to.dispatchEvent(dragEvent("drop", dt, b));
  else to.dispatchEvent(dragEvent("dragleave", dt, b));
  from.dispatchEvent(dragEvent("dragend", dt, b));
  return true;
}

/** The pointer and mouse way (pages that drag with their own mouse code): press on the item, move in steps, release on the place. */
function pointerDrag(from: Element, to: Element, a: { x: number; y: number }, b: { x: number; y: number }): void {
  const ev = (type: string, p: { x: number; y: number }, buttons: number) => {
    const init = { bubbles: true, cancelable: true, composed: true, clientX: p.x, clientY: p.y, button: 0, buttons, view: window, pointerId: 1, pointerType: "mouse", isPrimary: true };
    return type.startsWith("pointer") ? new PointerEvent(type, init) : new MouseEvent(type, init);
  };
  const at = (p: { x: number; y: number }, fallback: Element) => document.elementFromPoint(p.x, p.y) ?? fallback;
  from.dispatchEvent(ev("pointerdown", a, 1));
  from.dispatchEvent(ev("mousedown", a, 1));
  const STEPS = 6;
  for (let i = 1; i <= STEPS; i += 1) {
    const p = { x: a.x + ((b.x - a.x) * i) / STEPS, y: a.y + ((b.y - a.y) * i) / STEPS };
    const over = i === STEPS ? to : at(p, to);
    over.dispatchEvent(ev("pointermove", p, 1));
    over.dispatchEvent(ev("mousemove", p, 1));
  }
  to.dispatchEvent(ev("pointerup", b, 0));
  to.dispatchEvent(ev("mouseup", b, 0));
}

/**
 * DRAG with an effect check: the HTML5 way first, then the pointer way when the page did not react. No value is
 * used (value-blind). A place or item that looks like a gate is refused (R1). No reaction to either way: `no_effect`.
 */
export async function drag(src: Element, dst: Element): Promise<ExecReply> {
  if (looksLikeGate(src) || looksLikeGate(dst)) return fail("gate");
  const from = src.closest('[draggable="true"]') ?? src;
  if (from === dst || from.contains(dst)) return fail("invalid_act");
  const self = [from, dst];
  const root = from.getRootNode();
  const leave = watchLeave();
  try {
    for (const way of ["html5", "pointer"] as const) {
      const before = markPage(self, root);
      const mark = dropMark(from, dst);
      const a = centre(from);
      const b = centre(dst);
      if (way === "html5") {
        if (!html5Drag(from, dst, a, b)) continue;
      } else pointerDrag(from, dst, a, b);
      await waitReaction(leave, EFFECT_MS, () => quickReacted(before)() || dropMark(from, dst) !== mark);
      if (leave.left() || pageReacted(before, markPage(self, root)) || dropMark(from, dst) !== mark) return OK;
      if (inFlight.aborted) return OK; // J6: the drag was done; no next way after the user's stop
    }
    return fail("no_effect");
  } finally {
    leave.stop();
  }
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
  if (act.op === OP.DRAG) {
    const to = act.to_id === undefined ? undefined : refs[act.to_id];
    if (act.to_id === undefined || !to?.isConnected) return fail("stale_target");
    if (gated.has(act.to_id)) return fail("gate"); // R1: nothing is dropped onto a gate control
    return drag(el, to);
  }
  if (act.op === OP.CLICK) return click(el);
  if (act.op === OP.TYPE) return type(el, req);
  if (act.op === OP.SELECT) return select(el, req);
  return fail("invalid_act");
}

// ── M12: approved click (J3), secret fill (J4), abort (J6). Worker messages only (sender check below). ──────────

/** J3 / J4 worker -> content script: the element is the fresh LOCAL look's id at `epoch` (the worker matched it). */
const zApprovedClick = z.strictObject({ type: z.literal("approved_click"), target_id: z.int().min(0), epoch: z.int().min(0), login: z.literal(true).optional() });
const zSecretFill = z.strictObject({
  type: z.literal("secret"),
  host: z.string().min(1).max(253),
  target_id: z.int().min(0),
  epoch: z.int().min(0),
  value: z.string().min(1).max(4096),
  deadline: z.number(),
});

/**
 * J3 (D-cc2): ONE click the user approved in the app ("Click Submit on <site>?" Yes). Only a SUBMIT control or a
 * plain button by its own label (never PAYMENT / OTP / LOGIN / signing, never a password box), the pointer way only:
 * no second way, no Enter (a repeat could send twice, D-108).
 */
export async function approvedClick(req: z.infer<typeof zApprovedClick>): Promise<ExecReply> {
  if (req.epoch !== epoch) return fail("stale_target");
  const el = refs[req.target_id];
  if (!el?.isConnected) return fail("stale_target");
  if (el instanceof HTMLInputElement && !BUTTON_TYPES.has(el.type)) return fail("gate");
  const input = el instanceof HTMLInputElement;
  // Same rule as looksLikeGate: each own label judged alone (a joined label would pass the length cap and hide the gate).
  const kind = gateOfFacts({
    tag: el.tagName, type: input ? el.type : null, role: input || el instanceof HTMLAnchorElement ? null : "button", // an approved target is a button whatever its markup
    labels: [el.getAttribute("aria-label"), el.getAttribute("title"), input ? el.value : (el.textContent ?? "").slice(0, 200)],
    nested: !input && el.querySelector(NESTED_SEL) !== null,
  })?.kind;
  if (!mayApprovedClick(kind, req.login === true)) return fail("gate");
  if (req.login === true) {
    // D-stop: code's own login press: the top frame, and the button's form has ONE password box that holds a value (length only).
    const pw = Array.from((el.closest("form") ?? document).querySelectorAll<HTMLInputElement>('input[type="password"]'));
    if (!loginFilledHere({ top: window.top === window, passwordLengths: pw.map((p) => p.value.length) })) return fail("gate");
  }
  if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") return fail("no_match");
  el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  if (isOccluded(el)) return fail("occluded");
  // B1: the one approved click is a trusted click when the point is on the button; else the synthetic pointer way.
  if (cdpAvailable()) {
    const a = aim(el);
    let trusted = false;
    if (landsOn(el, a.hit)) {
      const m = await cdpAsk({ op: "move", x: a.x, y: a.y, approved: true });
      if (m.ok) trusted = true;
      else if (m.reason === "held" || m.reason === "refused") return fail("gate"); // nobody approved / a gate is held: never click, not even synthetic
      else if (!noCommandSent(m)) return fail("exec_error"); // the move errored: do not click blind
    }
    if (trusted) {
      const p = await cdpAsk({ op: "press", x: a.x, y: a.y, approved: true });
      if (p.ok) return OK;
      // D-108: once a trusted press may have reached the page (reply lost, release errored on a navigation) never click a second time:
      // the worker takes a fresh snapshot and sees. Synthetic only when no command was sent (no_attach / no_api / frame).
      if (p.reason === "held" || p.reason === "refused") return fail("gate"); // stopped before any press command (held: a gate/pause/stop came between move and press)
      if (!noCommandSent(p)) return OK;
    }
  }
  press(el);
  return OK;
}

/**
 * J4 (D-cc1): type the saved password into the login form's password box. Only an `<input type=password>` of the
 * look the worker matched; the value is taken out of the request and dropped right after (never read back, logged
 * or stored). No other field ever gets a secret.
 */
function secretFill(req: z.infer<typeof zSecretFill>): ExecReply {
  const value = req.value;
  req.value = "";
  if (Date.now() > req.deadline) return fail("value_expired");
  if (req.epoch !== epoch) return fail("stale_target");
  // D-rev12: only the top frame of the login page's own host (the secret is named by that host).
  if (!mayFillSecretHere({ top: window === window.top, hostname: location.hostname }, req.host)) return fail("gate");
  const el = refs[req.target_id];
  if (!(el instanceof HTMLInputElement) || !el.isConnected || el.type !== "password") return fail("no_match");
  if (el.disabled || el.readOnly) return fail("no_match");
  el.focus();
  el.select();
  for (const s of typeSteps(value)) {
    if ("set" in s) setNativeValue(el, value);
    else el.dispatchEvent(s.kind === "key" ? new KeyboardEvent(s.type, s.init) : new InputEvent(s.type, s.init));
  }
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.blur();
  return OK;
}

/** Worker messages beside `do`: abort (J6), approved click (J3), secret fill (J4). True = handled. */
function onHandsMessage(msg: { type?: unknown }, sendResponse: (r: ExecReply) => void): boolean {
  if (msg.type === "abort") {
    inFlight.abort();
    sendResponse(OK);
    return true;
  }
  if (msg.type === "approved_click") {
    const p = zApprovedClick.safeParse(msg);
    void (p.success ? approvedClick(p.data) : Promise.resolve(fail("invalid_act"))).catch(() => fail("exec_error")).then(sendResponse);
    return true;
  }
  if (msg.type === "secret") {
    const p = zSecretFill.safeParse(msg);
    delete (msg as { value?: unknown }).value; // only `p.data` holds it now, until secretFill takes it
    try { sendResponse(p.success ? secretFill(p.data) : fail("invalid_act")); } catch { sendResponse(fail("exec_error")); }
    if (p.success) p.data.value = "";
    return true;
  }
  return false;
}

/** Runtime message handler for `{type:"do"}` from the service worker. Other messages are ignored. */
export function onExecuteMessage(
  msg: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: (r: ExecReply) => void,
): boolean {
  if (sender.id !== chrome.runtime.id || sender.tab) return false; // only our own service worker
  if (typeof msg !== "object" || msg === null) return false;
  if (onHandsMessage(msg as { type?: unknown }, sendResponse)) return true; // the approved click answers after its CDP calls
  if ((msg as { type?: unknown }).type !== "do") return false;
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
    inFlight.reset(); // J6: a new act; an abort from before does not count
    markAct(); // C3: the settle cap counts from here
    armSettle(); // watch the DOM from the moment of the act: the snapshot after it waits for the page to go quiet
    reply = exec(req); // an ARIA select takes the value out of `req` before its first await
  } catch {
    reply = fail("exec_error"); // no error text: it could quote page content
  } finally {
    req.value = undefined;
    req.file = undefined;
  }
  // The quiet window starts when the act ENDS: typing changes no observed attribute, so without this a snapshot
  // right after a TYPE sees a stale "last change" and returns before an autocomplete list or XHR result draws.
  const done = (r: ExecReply) => {
    noteChange("act");
    sendResponse(r);
  };
  if (!(reply instanceof Promise)) {
    done(reply);
    return false;
  }
  void reply.catch(() => fail("exec_error")).then(done);
  return true; // async reply
}
