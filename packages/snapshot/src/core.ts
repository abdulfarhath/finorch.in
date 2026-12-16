// Value-blind snapshotter core (docs/03). Pure TS: no DOM, no network, no Node crypto.
// The input tree carries flags (filled, disabled...), never field values (R2/R3).
import type { FieldState } from "@orchesh/shared";

/** Structural view of one page element. The adapter fills it; it never holds a field value. */
export interface SnapNode<R = unknown> {
  tag: string;
  attrs: Readonly<Record<string, string | undefined>>;
  /** This node's own text nodes, joined. Never set for value-bearing nodes (textarea, contenteditable). */
  text: string;
  /** Accessible name resolved by the adapter: aria-labelledby, aria-label, <label>, placeholder, title. */
  label?: string;
  filled?: boolean;
  disabled?: boolean;
  hidden?: boolean;
  /**
   * Not shown itself, but its children may be (`visibility:hidden` with a `visibility:visible` child: Gmail's compose
   * dock, pass-through overlay wrappers). Its own text and role are skipped; the children are walked one by one.
   */
  hiddenSelf?: boolean;
  /** An open dialog or top layer starts here (adapter: `<dialog open>`, popover). ARIA dialogs are read from attrs. */
  layer?: boolean;
  /** `label` is the name of an inner icon (alt / aria-label / title of a child node), not the control's own name. */
  iconName?: boolean;
  /**
   * A list / grid row (`role=listitem|row|gridcell`) that is focusable or sets `cursor:pointer` itself, with a markup
   * name in `label` (adapter): a button when it holds no other control (a chat app's chat row or its
   * clickable cell in the chat list or the search results).
   */
  row?: boolean;
  /** FAST-LEARN C6: the box lies wholly outside the viewport (adapter geometry). Not part of the page signature. */
  off?: boolean;
  /**
   * CORE3-A2: structural search control (adapter): `input[type=search]`, `role=searchbox`, or a text box / button inside a
   * `role=search` landmark. Page markup only (no label word decides it). Not part of the page signature.
   */
  search?: boolean;
  /** CORE3-B5: the raw `action` attribute of the search box's form (adapter); core turns it into a value-blind path. */
  action?: string;
  /** CORE3-B5: Enter may be pressed in this box (shared `mayPressEnterOn` on the live element; adapter, search boxes only). */
  enter?: boolean;
  /**
   * First stable one of `data-testid`, `id`, `name` (stable.ts), set by the adapter only when the control has no label
   * of its own. Page markup, not a user value; the value guard still runs on it. Not part of the page signature.
   */
  key?: string;
  /** Combobox option texts (static, V4). */
  options?: readonly string[];
  /** Options come from an ARIA popup (page script, may echo typed text): shown only when static (V4). */
  ariaOptions?: boolean;
  /** Text of the shown option. Kept only if it is in the static set (V4). */
  selected?: string;
  children: readonly SnapNode<R>[];
  /** D-rev35: the place of this node's own text in a list / log / feed / scrolling region (adapter geometry). */
  dir?: "in" | "out";
  reg?: string;
  /** Back-reference for the executor (e.g. the DOM element). Never serialised. */
  ref?: R;
}

export type Role =
  | "textbox" | "combobox" | "checkbox" | "radio" | "file" | "button" | "tab"
  | "link" | "heading" | "error" | "text";

export interface SnapEl {
  id: number;
  role: Role;
  /** Kept text: a label, an error, a heading or static text. */
  label?: string;
  /** Shape of text that is not kept (V2). */
  shape?: { len: number; digits: boolean; /** D-rev37: only digits, spaces and number marks (a time, a badge, a count). */ num?: true };
  state?: FieldState;
  /** Password / OTP / captcha input: role + label only (V6). */
  secret?: true;
  opts?: number;
  /** D-choices: the options that are static page text (the AI table lists these by label; R3). */
  shownOptions?: string[];
  options?: string[];
  selected?: string;
  /** Inside an open dialog / top layer (role=dialog, alertdialog, aria-modal, `<dialog open>`): first in the explorer's table. */
  layer?: true;
  /**
   * The label is an inner icon's alt / aria-label / title (an icon-only button or link). A gate word in it guards the
   * control (code never acts on it) but does not open a gate by itself: icon tooltips are too loose a signal.
   */
  icon?: true;
  /**
   * A focusable list / grid row shown as a button (`SnapNode.row`: a chat app's chat row). Its label is the row's title,
   * which is user content (a chat named "ShopPay"): a gate word in it guards the row but does not open a gate.
   */
  row?: true;
  /** FAST-LEARN C6: wholly outside the viewport when the snapshot was taken: the explorer's table lists it short (never in the page signature). */
  off?: true;
  /**
   * CORE3-A2: a search box or the button of a search form, by markup (`SnapNode.search`). Code types a search with
   * Enter (submit) and counts a click on it as done only when the address or the results changed.
   */
  search?: true;
  /**
   * CORE3-B5: on a search box: the extension's own rule (`mayPressEnterOn`) allows Enter here (a text `<input>` in a form with no
   * password box). The server's direct search types only into a box that says so; absent = no (typed the normal way).
   */
  enter?: true;
  /**
   * CORE3-B5: on a search box whose form names an `action`: the path that form sends to (`urlPattern`, no query, ids as ":id").
   * The server's direct search goes only where this equals the template's own path. Absent = unknown.
   */
  action?: string;
  /**
   * A control with no kept label: its stable site-written id (`SnapNode.key`). The step saver stores it as `#<key>`
   * so replay does not depend on position. Never in the page signature, never in the AI's tables (D-150).
   */
  key?: string;
  /**
   * D-rev35: a text item of a list / log / feed / scrolling region by its place in it (adapter geometry, no word list):
   * "out" = right-aligned (the user's own message bubble), "in" = left-aligned. Absent: not in such a region, or centered
   * / full width. Direction only, never text.
   */
  dir?: "in" | "out";
  /** D-rev36: the list / log / scrolling region (a small number, in order of first use) this text item sits in. */
  reg?: string;
  /**
   * Live run 4: the element is, or is inside, an item the page lets the user drag (`draggable="true"`, markup only). The
   * explorer's table lists it (a text with no kept label too, as `<para …> draggable`), so the AI can DRAG it.
   */
  drag?: true;
  /**
   * Live run 7 (video-play-l2): a link whose address carries a `list=` query (a playlist or a video-site "Mix" radio), or a row
   * that holds one (a result title heading around its link). Opening it
   * plays other items after the first by itself, so the one item an order asked for does not stay open. Markup only (a
   * flag, never the address). The explorer's table marks it `opens-playlist`; training refuses it once for an order that
   * names no list.
   */
  playlist?: true;
  /**
   * Replay-lists: a link or button inside one item of a repeated sibling list (result rows / cards / table rows): the
   * list's markup descriptor (`listKey`: container and item shape from tag, role, class, id; never text) and the item's
   * 0-based place among the items of that shape. Page markup only (value-guarded). Not in the page signature or AI tables.
   */
  list?: string;
  item?: number;
}

export interface Snapshot {
  page_sig: string;
  url_path: string;
  els: SnapEl[];
  /** Hashes of non-static free text. Server-only input for page_signatures.static_text_set; never sent to the AI. */
  text_hashes: string[];
}

interface SnapshotOptions {
  url: string;
  /** Static text set (text hashes) for a page signature, as the server last sent it. */
  staticSet?: (pageSig: string) => ReadonlySet<string> | undefined;
}

/** `refs[id]` is the source node's ref for element `id`. */
interface SnapshotResult<R> {
  snapshot: Snapshot;
  refs: (R | undefined)[];
}

// FNV-1a 64-bit over UTF-16 code units (low byte, then high byte). Same result in browser and Node.
const FNV_PRIME = 0x100000001b3n;
const MASK = 0xffffffffffffffffn;
export function fnv64(s: string): string {
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h = ((h ^ BigInt(c & 0xff)) * FNV_PRIME) & MASK;
    h = ((h ^ BigInt(c >> 8)) * FNV_PRIME) & MASK;
  }
  return h.toString(16).padStart(16, "0");
}

/** 64-bit FNV-1a hash as two 32-bit halves (same bytes as fnv64; no BigInt). FNV prime = 2^40 + 0x1b3. */
export const fnv64Hex = (hi: number, lo: number) => hi.toString(16).padStart(8, "0") + lo.toString(16).padStart(8, "0");

/**
 * Calls `each(hi, lo, k)` with fnv64(head + tail.slice(0, k)) as two 32-bit halves, for every k from `min` to
 * min(tail.length, max), in one pass (M9 H1: the server hashes word prefixes of page labels to match them with
 * value hashes, no decrypt). Numbers, not strings, so a caller can drop most prefixes by `hi` before it builds a hex.
 */
export function fnv64PrefixScan(head: string, tail: string, min: number, max: number, each: (hi: number, lo: number, k: number) => void): void {
  let hi = 0xcbf29ce4, lo = 0x84222325;
  const step = (byte: number) => {
    lo = (lo ^ byte) >>> 0;
    const l = lo * 0x1b3;
    hi = (Math.imul(hi, 0x1b3) + Math.floor(l / 0x100000000) + ((lo << 8) >>> 0)) >>> 0;
    lo = l >>> 0;
  };
  for (let i = 0; i < head.length; i++) { const c = head.charCodeAt(i); step(c & 0xff); step(c >> 8); }
  const end = Math.min(tail.length, max);
  for (let k = 1; k <= end; k++) {
    const c = tail.charCodeAt(k - 1);
    step(c & 0xff);
    step(c >> 8);
    if (k >= min) each(hi, lo, k);
  }
}

/** fnv64(head + tail.slice(0, k)) for every k from `min` to min(tail.length, max), as hex (fnv64PrefixScan). */
export function fnv64Prefixes(head: string, tail: string, min: number, max = Infinity): string[] {
  const out: string[] = [];
  fnv64PrefixScan(head, tail, min, max, (hi, lo) => out.push(fnv64Hex(hi, lo)));
  return out;
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

/** Hash used for the static text set. The server uses it to drop profile values from the set (docs/03 §4). */
export const textHash = (s: string) => fnv64(norm(s));

// Value guard: text matching these never enters the snapshot or the static set, even as a label.
// The AI proxy runs its own scan + canaries (V8); this is the first, fail-closed filter.
const VALUE_RE = [
  /[A-Z]{5}\d{4}[A-Z]/, // PAN (also inside GSTIN)
  /[A-Z]{4}0[A-Z0-9]{6}/, // IFSC
  /\d{6,}/, // Aadhaar, mobile, account no, TRN/ARN, PIN code
  /\d{4}[ -]\d{4}[ -]\d{4}/, // spaced Aadhaar
  /[^\s@]+@[^\s@]+\.[^\s@]+/, // email
];
export const looksLikeValue = (t: string) => VALUE_RE.some((re) => re.test(t));
const clip = (t: string) => {
  const s = t.replace(/[<>]/g, "");
  return s.length > 200 ? `${s.slice(0, 199)}…` : s;
};

const SKIP = new Set(["script", "style", "noscript", "template", "svg", "head", "datalist", "iframe", "option", "optgroup"]);
const FIELD_ROLES = new Set<Role>(["textbox", "combobox", "checkbox", "radio", "file"]);
const CONTROL_ROLES = new Set<Role>([...FIELD_ROLES, "button", "tab"]);
const ARIA_ROLES: Record<string, Role> = {
  textbox: "textbox", searchbox: "textbox", combobox: "combobox", listbox: "combobox",
  checkbox: "checkbox", switch: "checkbox", radio: "radio", button: "button", menuitem: "button",
  // D-choices: the items of an open menu are choices like a radio group (GitHub's visibility menu, a portal's year
  // menu). A lone `option` (outside a listbox) is NOT given an id: such lists are typeahead suggestions that echo what
  // was typed (V4), and a real option list is a listbox (its options are read apart, static only).
  menuitemradio: "radio", menuitemcheckbox: "checkbox",
  tab: "tab", link: "link", heading: "heading", alert: "error",
};
/**
 * D-choices: a popup of choices is a layer, like a dialog: a menu, and a listbox shown apart from its field (no label of
 * its own; a labelled listbox is an ordinary field of the form).
 */
const popupLayer = (n: SnapNode<unknown>, role: string | undefined) => role === "menu" || (role === "listbox" && !n.label);
// Live runs 5 and 6 (form-text): the form site marks a refused field with "field-error" (red box, no output after Submit); read
// as a field in error, the explorer sees why Submit did nothing instead of idling on an unchanged page.
const ERROR_CLASS = /(^|\s)(error|errors|error-msg|errormsg|err-msg|invalid-feedback|text-danger|field-validation-error|field-error|is-invalid|has-error)(\s|$)/i;
const SECRET = /password|passcode|otp|one-time|captcha/i;

function roleOf(n: SnapNode<unknown>): Role | undefined {
  const aria = ARIA_ROLES[(n.attrs.role ?? "").trim().split(/\s+/)[0] ?? ""];
  if (aria) return aria;
  if (n.row && n.label && !hasControl(n)) return "button";
  switch (n.tag) {
    case "input": {
      const t = (n.attrs.type ?? "text").toLowerCase();
      if (t === "hidden") return undefined;
      if (t === "checkbox" || t === "radio" || t === "file") return t;
      if (t === "submit" || t === "button" || t === "reset" || t === "image") return "button";
      return "textbox";
    }
    case "textarea": return "textbox";
    case "select": return "combobox";
    case "button": return "button";
    case "a": return n.attrs.href !== undefined ? "link" : undefined;
    case "h1": case "h2": case "h3": case "h4": case "h5": case "h6": return "heading";
  }
  if (n.attrs.contenteditable === "" || n.attrs.contenteditable === "true") return "textbox";
  if (ERROR_CLASS.test(n.attrs.class ?? "") && norm(n.text)) return "error";
  return undefined;
}

const isHidden = (n: SnapNode<unknown>) =>
  n.hidden === true || SKIP.has(n.tag) || n.attrs.hidden !== undefined || n.attrs["aria-hidden"] === "true";

function deepText(n: SnapNode<unknown>): string {
  if (isHidden(n)) return "";
  return [n.hiddenSelf ? "" : n.text, ...n.children.map(deepText)].join(" ");
}

/** An open dialog / top layer starts at this node. */
const isLayer = (n: SnapNode<unknown>) => {
  const role = (n.attrs.role ?? "").trim().split(/\s+/)[0];
  return n.layer === true || role === "dialog" || role === "alertdialog" || n.attrs["aria-modal"] === "true" || popupLayer(n, role);
};

const hasControl = (n: SnapNode<unknown>): boolean =>
  n.children.some((c) => !isHidden(c) && (CONTROL_ROLES.has(roleOf(c) as Role) || hasControl(c)));

/**
 * D-choices: an ARIA choice item (menuitemradio, menuitemcheckbox, a div with role radio / checkbox) is
 * named by its own text, like a menuitem button (page text: the item's label), and is "filled" when it is the one
 * checked / selected. A native input keeps its own label and state.
 */
const ARIA_ITEMS = new Set(["menuitemradio", "menuitemcheckbox", "radio", "checkbox", "switch"]);
const ariaItem = (n: SnapNode<unknown>) => !["input", "select", "textarea"].includes(n.tag) && ARIA_ITEMS.has((n.attrs.role ?? "").trim().split(/\s+/)[0] ?? "");

function stateOf(n: SnapNode<unknown>): FieldState {
  const cls = n.attrs.class ?? "";
  if (n.disabled || n.attrs["aria-disabled"] === "true") return "disabled";
  if (ariaItem(n)) return n.attrs["aria-checked"] === "true" || n.attrs["aria-selected"] === "true" ? "filled" : "empty";
  if (n.attrs["aria-invalid"] === "true" || ERROR_CLASS.test(cls) || (/ng-invalid/.test(cls) && /ng-dirty|ng-touched/.test(cls))) return "error";
  return n.filled ? "filled" : "empty";
}

interface Raw<R> {
  role: Role;
  name: string;
  /** Labels, headings and errors are always kept (V3, V7); other text follows the static rule (V2). */
  isLabel: boolean;
  state?: FieldState;
  secret: boolean;
  options?: readonly string[];
  /** Options come from an ARIA popup (page script, may echo typed text): shown only when static (V4). */
  ariaOptions?: boolean;
  selected?: string;
  layer: boolean;
  icon?: boolean;
  row?: boolean;
  off?: boolean;
  search?: boolean;
  enter?: boolean;
  action?: string;
  key?: string;
  dir?: "in" | "out";
  reg?: string;
  /** Replay-lists: the list item this element sits in (`SnapEl.list` / `SnapEl.item`). */
  at?: ListAt;
  /** Live run 4: the draggable item this element is or sits in (`SnapEl.drag`). */
  drag?: DragAt;
  /** Live run 7: a link to a playlist / Mix (`SnapEl.playlist`). */
  playlist?: boolean;
  ref?: R;
}

/** Live run 7: an address that opens a list (`?list=` / `&list=`: a playlist, a video site's mix radio). Query key only. */
const PLAYLIST_HREF = /[?&]list=[^&#]/;
/**
 * The element is such a link, or holds one (a role owns its subtree: a video site's result title is `<h3><a href=…>`, read as one
 * heading row, and a click on that row follows the link inside).
 */
function opensList(n: SnapNode<unknown>): boolean {
  if (n.tag === "a" && PLAYLIST_HREF.test(n.attrs.href ?? "")) return true;
  return n.children.some(opensList);
}

/** Live run 4: a `draggable="true"` item: its stable site-written id, given to the first element of the item only. */
type DragAt = { key?: string; keyed: boolean };

/** Replay-lists: the innermost repeated-sibling list item an element sits in. */
type ListAt = { list: string; item: number };

const LIST_TOKEN = /[^A-Za-z0-9_-]/g;
/** Markup words of a node (tag, role, classes): its "shape". No text, no attribute value but these. */
function shapeOf(n: SnapNode<unknown>): string {
  const tok = (t: string) => t.replace(LIST_TOKEN, "_").slice(0, 32);
  const role = (n.attrs.role ?? "").trim().split(/\s+/)[0] ?? "";
  const cls = [...new Set((n.attrs.class ?? "").split(/\s+/).filter(Boolean).map(tok))].sort().slice(0, 6);
  return `${tok(n.tag)}${role ? `[${tok(role)}]` : ""}${cls.length ? `.${cls.join(".")}` : ""}`;
}
/** A container's descriptor: its shape and a stable site id (none that holds a digit run or looks like a value). */
function boxOf(n: SnapNode<unknown>): string {
  const id = (n.attrs.id ?? "").trim();
  return `${shapeOf(n)}${id && id.length <= 40 && !/\d{2,}/.test(id) && !looksLikeValue(id) ? `#${id.replace(LIST_TOKEN, "_")}` : ""}`;
}
/** Containers whose children are cells of one row, not items (a table row, an ARIA row): the list is the row's parent. */
const CELL_HOLDERS = new Set(["tr", "select", "datalist", "optgroup"]);
/** Containers that are a list by markup (their children are items even when only one is left). */
const LIST_HOLDERS = new Set(["ul", "ol", "tbody"]);
const LIST_ROLES = new Set(["list", "listbox", "grid", "feed", "rowgroup", "tree", "table"]);

/** Per snapshot: each list container's key (a second container of the same descriptor gets `~2`, `~3` ...). */
type ListKeys = { of: Map<object, string>; seen: Map<string, number> };

// shortcut: an item's shape is its tag + role + class set, and the innermost list wins (an item with one extra class, e.g. "selected", counts as another list) — upgrade: the item shape shared by most siblings, plus a container path (2-3 levels) so a nested pair inside one card is not taken for the list
/** The item context of each child of `n` (children of a shape that repeats 2+ times are items of one list). */
function itemsOf<R>(n: SnapNode<R>, keys: ListKeys): (ListAt | undefined)[] {
  const role = (n.attrs.role ?? "").trim().split(/\s+/)[0] ?? "";
  if (CELL_HOLDERS.has(n.tag) || role === "row" || n.children.length === 0) return [];
  const shapes = n.children.map((c) => (isHidden(c) ? "" : shapeOf(c)));
  const count = new Map<string, number>();
  for (const sh of shapes) if (sh) count.set(sh, (count.get(sh) ?? 0) + 1);
  // A list by markup (ul / ol / tbody, an ARIA list role) holds items even when one hit is left; any other box only
  // when a child shape repeats.
  const min = LIST_HOLDERS.has(n.tag) || LIST_ROLES.has(role) ? 1 : 2;
  if (![...count.values()].some((v) => v >= min)) return [];
  let box = keys.of.get(n);
  if (box === undefined) {
    const base = boxOf(n);
    const k = (keys.seen.get(base) ?? 0) + 1;
    keys.seen.set(base, k);
    box = k === 1 ? base : `${base}~${k}`;
    keys.of.set(n, box);
  }
  const place = new Map<string, number>();
  return shapes.map((sh) => {
    if (!sh || (count.get(sh) ?? 0) < min) return undefined;
    const list = `${box}>${sh}`.slice(0, 160);
    if (looksLikeValue(list)) return undefined;
    const item = place.get(sh) ?? 0;
    place.set(sh, item + 1);
    return { list, item };
  });
}

function walk<R>(n: SnapNode<R>, out: Raw<R>[], quiet: boolean, inLayer = false, at?: ListAt, keys: ListKeys = { of: new Map(), seen: new Map() }, inDrag?: DragAt): void {
  if (isHidden(n)) return;
  const drag = inDrag ?? (n.attrs.draggable === "true" ? { key: n.key, keyed: false } : undefined);
  const dragOf = drag ? { drag } : {};
  const layer = inLayer || isLayer(n);
  const items = itemsOf(n, keys);
  const next = (i: number) => items[i] ?? at;
  if (n.hiddenSelf) {
    n.children.forEach((c, i) => walk(c, out, quiet, layer, next(i), keys, drag));
    return;
  }
  const own = roleOf(n);
  // Live runs 5 and 6 (repo-file, every level): a code-hosting site's code view keeps an EMPTY `role="alert"` live region on the page (a
  // screen-reader announcer, `&nbsp;` only). Read as an error, it made the run refuse every DONE ("the page shows 1 error")
  // with package.json open. An alert with no text says nothing: it is no error, and what it holds is read as usual.
  const role = own === "error" && !norm(n.label || deepText(n)) ? undefined : own;
  if (role) {
    const field = FIELD_ROLES.has(role);
    const name = field ? (ariaItem(n) ? n.label || deepText(n) : n.label ?? "")
      : role === "error" && n.attrs.role !== "alert" ? n.text
      : n.label || deepText(n);
    const secret = role === "textbox" &&
      SECRET.test([n.attrs.type, n.attrs.autocomplete, n.attrs.name, n.attrs.id, n.label].join(" "));
    const state = secret ? undefined : field ? stateOf(n) : stateOf(n) === "disabled" ? "disabled" : undefined;
    const isLabel = role !== "link" || n.label !== undefined;
    const icon = n.iconName === true && !!n.label && name === n.label;
    const row = n.row === true && role === "button";
    const search = n.search === true && !secret && (role === "textbox" || role === "combobox" || role === "button");
    out.push({ role, name, isLabel, state, secret, options: n.options, ariaOptions: n.ariaOptions, selected: n.selected, layer, icon, row, off: n.off === true, search, enter: search && n.enter === true, action: search ? n.action : undefined, key: n.key, ...(at && (role === "link" || role === "button") ? { at } : {}), ...dragOf, ...(!field && opensList(n) ? { playlist: true } : {}), ref: n.ref });
    // Error containers with own text may wrap other content; every other role owns its subtree.
    if (role === "error" && n.attrs.role !== "alert") n.children.forEach((c, i) => walk(c, out, quiet, layer, next(i), keys, drag));
    return;
  }
  if (n.tag === "label") {
    // Attached labels become the control's name (adapter). A loose label is kept text (V7).
    if (n.attrs.for === undefined && !hasControl(n)) {
      out.push({ role: "text", name: deepText(n), isLabel: true, secret: false, layer, ...dragOf, ref: n.ref });
      return;
    }
    n.children.forEach((c, i) => walk(c, out, true, layer, next(i), keys, drag));
    return;
  }
  if (!quiet && norm(n.text)) out.push({ role: "text", name: n.text, isLabel: false, secret: false, layer, ...(n.dir ? { dir: n.dir } : {}), ...(n.reg !== undefined ? { reg: n.reg } : {}), ...dragOf, ref: n.ref });
  n.children.forEach((c, i) => walk(c, out, quiet, layer, next(i), keys, drag));
}

/** URL path pattern: no query, SPA hash route kept, id-like segments replaced by `:id`. */
export function urlPattern(url: string): string {
  const m = /^(?:[a-z][a-z0-9+.-]*:\/\/[^/?#]*)?([^?#]*)(?:\?[^#]*)?(?:#!?(\/[^?]*))?/i.exec(url);
  const path = (m?.[1] || "/") + (m?.[2] ? `#${m[2]}` : "");
  return path.split("/").map((s) => (/\d|@|=|^[\w-]{20,}$/.test(s) ? ":id" : s)).join("/");
}

/** Builds the value-blind snapshot. Page signature = hash of URL pattern + unique (control role, label) pairs (docs/04 §3). */
export function snapshot<R>(root: SnapNode<R>, opts: SnapshotOptions): SnapshotResult<R> {
  const all: Raw<R>[] = [];
  walk(root, all, false);
  const raws = capRaws(all);

  const url_path = urlPattern(opts.url);
  const shape = new Set<string>();
  for (const r of raws) {
    if (!CONTROL_ROLES.has(r.role)) continue;
    const t = norm(r.name);
    shape.add(`${r.role}:${t && !looksLikeValue(t) ? t : "#"}`);
  }
  const page_sig = fnv64([url_path, ...[...shape].sort()].join("\n"));

  const statics = opts.staticSet?.(page_sig);
  const hashes = new Set<string>();
  const keep = (raw: string, always: boolean): Pick<SnapEl, "label" | "shape"> => {
    const t = norm(raw);
    if (!t) return {};
    const shapeOf = { shape: { len: t.length, digits: /\d/.test(t), ...(/^[\d\s:.,+\-/]+$/.test(t) ? { num: true as const } : {}) } };
    if (looksLikeValue(t)) return shapeOf;
    if (always) return { label: clip(t) };
    const h = fnv64(t);
    if (statics?.has(h)) return { label: clip(t) };
    hashes.add(h);
    return shapeOf;
  };

  const els = raws.map((r, id): SnapEl => {
    const el: SnapEl = { id, role: r.role, ...keep(r.name, r.isLabel) };
    if (r.layer) el.layer = true;
    if (r.icon && el.label !== undefined) el.icon = true;
    if (r.row) el.row = true;
    if (r.off) el.off = true;
    if (el.role === "text") { if (r.dir) el.dir = r.dir; if (r.reg !== undefined) el.reg = r.reg; }
    if (r.search) el.search = true;
    if (r.search && r.enter) el.enter = true;
    if (r.at && !r.secret) { el.list = r.at.list; el.item = r.at.item; }
    if (r.search && r.action !== undefined) {
      try {
        // Same origin only (another origin: unknown), the path alone: no query, no fragment.
        const u = new URL(r.action, opts.url);
        if (u.origin === new URL(opts.url).origin) { const a = urlPattern(`${u.origin}${u.pathname}`); if (a.length <= 200 && /^\/[^?#]*$/.test(a)) el.action = a; }
      } catch { /* no usable action: unknown */ }
    }
    if (r.secret) return { ...el, secret: true };
    if (r.key && el.label === undefined && CONTROL_ROLES.has(r.role) && !looksLikeValue(r.key)) el.key = r.key;
    if (r.drag) {
      el.drag = true;
      // Live run 4: the item's own stable id names its first element with no label ("#column-a"), so a saved DRAG finds it.
      if (!r.drag.keyed && el.key === undefined && el.label === undefined && r.drag.key && !looksLikeValue(r.drag.key)) { el.key = r.drag.key; r.drag.keyed = true; }
    }
    if (r.playlist) el.playlist = true;
    if (r.state) el.state = r.state;
    if (r.options) {
      el.opts = r.options.length;
      const safe = r.options.map(norm).filter((o) => o && !looksLikeValue(o));
      // A native <select> lists page markup. An ARIA popup is filled by script and can echo what the user typed or
      // saved (typeahead): keep an option only when it is static text, else only its hash leaves (R3, docs/03 V4).
      el.options = (r.ariaOptions ? safe.filter((o) => { const h = fnv64(o); if (statics?.has(h)) return true; hashes.add(h); return false; }) : safe).map(clip);
      // D-choices (R3): the AI table lists an option by label only when it is static page text (a native select can
      // list client names, directors, contacts: those stay a count).
      const fixed = el.options.filter((o) => statics?.has(fnv64(norm(o))) === true);
      if (fixed.length) el.shownOptions = fixed;
    }
    const sel = r.selected === undefined ? "" : norm(r.selected);
    if (sel && !looksLikeValue(sel)) {
      const h = fnv64(sel);
      if (statics?.has(h)) el.selected = clip(sel);
      else hashes.add(h);
    }
    return el;
  });

  return {
    snapshot: { page_sig, url_path, els, text_hashes: [...hashes].sort().slice(0, SNAP_MAX_HASHES) },
    refs: raws.map((r) => r.ref),
  };
}

/**
 * Live run 6 (docs-three-pages, a reference site's fs.html): a huge reference page gave more elements than the
 * server's frame schema takes (5000), so every snapshot of it was refused and the run sat on "On it. My plan:" with no
 * word. The snapshot itself now stays inside the frame limits: every control, heading and error is kept; past the cap,
 * free text and links are dropped from the END of the page (the AI table cuts those first anyway). Page order and the
 * refs stay aligned (ids are positions). The page signature is computed from every control before the cut.
 */
export const SNAP_MAX_ELS = 5000;
/** The frame schema's cap on `text_hashes` (server-only static text counter input). */
export const SNAP_MAX_HASHES = 20_000;
const DROPPABLE = new Set<Role>(["text", "link"]);
function capRaws<R>(raws: Raw<R>[]): Raw<R>[] {
  if (raws.length <= SNAP_MAX_ELS) return raws;
  const fixed = raws.reduce((n, r) => n + (DROPPABLE.has(r.role) ? 0 : 1), 0);
  if (fixed >= SNAP_MAX_ELS) return raws.filter((r) => !DROPPABLE.has(r.role)).slice(0, SNAP_MAX_ELS);
  let room = SNAP_MAX_ELS - fixed;
  return raws.filter((r) => !DROPPABLE.has(r.role) || room-- > 0);
}

/**
 * P0 (D-143): page text sits inside a `<page>` block of the prompt and JSON.stringify does not escape `<` / `>`, so
 * a label holding `</page>` could close the block early. Every page string that enters an AI table goes through
 * this: `<` -> `‹`, `>` -> `›`. The snapshotter strips both already (clip); this also covers a snapshot that came
 * from the extension (a trust boundary) or a label rewritten after the snapshot.
 */
export const escapeTags = (t: string) => t.replace(/</g, "\u2039").replace(/>/g, "\u203a");
const q = (t: string) => JSON.stringify(escapeTags(t));

/** D-choices: the most options (and their characters) a table line lists by label. */
const OPTIONS_SHOWN = 12;
const OPTIONS_CHARS = 240;

/** The `{{snapshot}}` table for prompts (docs/03 §1). Never includes text_hashes. */
export function toTable(s: Snapshot): string {
  const lines = [tableHead(s)];
  for (const el of s.els) {
    let line = `[${el.id}] ${el.role}`;
    if (el.label !== undefined) line += ` ${q(el.label)}`;
    else if (el.shape) line += ` <${el.role === "text" ? "para" : "text"} len=${el.shape.len} digits=${el.shape.digits ? "yes" : "no"}>`;
    if (el.secret) line += " secret";
    if (el.opts !== undefined) line += ` opts:${el.opts}`;
    // D-choices: a short list of STATIC options is shown (`shownOptions`), so the AI can ask the owner to pick one by
    // its label. A long list, or one with no static option, keeps the count only.
    if (el.shownOptions?.length && el.shownOptions.length <= OPTIONS_SHOWN && el.shownOptions.join("").length <= OPTIONS_CHARS) line += ` options=[${el.shownOptions.map(q).join(",")}]`;
    if (el.selected !== undefined) line += ` selected=${q(el.selected)}`;
    if (el.state) line += ` state=${el.state}`;
    if (el.drag) line += " draggable";
    if (el.playlist) line += " opens-playlist";
    lines.push(line);
  }
  return lines.join("\n");
}

/** First line of both tables. url_path comes from the page too: escaped like a label. */
const tableHead = (s: Snapshot) => `page_sig: ${escapeTags(s.page_sig)}  url_path: ${escapeTags(s.url_path)}`;

/** Hard budget of the explorer's page table (~1.8–2k tokens at ~3.5–4 chars per token). */
export const EXPLORER_TABLE_CHARS = 7_000;
/** Elements kept from a run of links / texts in a row (a product grid, a menu): then "+K more like these". */
const RUN_KEEP = 12;
/** FAST-LEARN C6: off-screen controls listed in the one short line (label cap, count cap). */
const OFF_LABEL = 30;
const OFF_KEEP = 15;
const LABEL_MAX: Partial<Record<Role, number>> = { link: 60, text: 80, heading: 100, button: 60, tab: 60 };

/** What the last action changed on the page (value-blind: ids and counts only). */
export interface PageDelta {
  /** Ids (in `after`) of elements that were not on the page before the action. */
  fresh: Set<number>;
  /** Elements of `before` that are gone. */
  gone: number;
  /** Another URL path, or most of the page is new: a new page, not a change in the page. */
  newPage: boolean;
}

/**
 * Elements of `after` that `before` did not have, by (role, label or shape, layer) with counts: a second identical
 * dialog is new too. State changes (empty -> filled) are not "new". Pure and value-blind.
 */
export function diffSnapshots(before: Snapshot, after: Snapshot): PageDelta {
  const key = (e: SnapEl) => `${e.role}\u0000${e.label ?? (e.shape ? `#${e.shape.len}` : "")}\u0000${e.secret ? 1 : 0}`;
  const count = (els: SnapEl[]) => {
    const m = new Map<string, number>();
    for (const e of els) m.set(key(e), (m.get(key(e)) ?? 0) + 1);
    return m;
  };
  const had = count(before.els);
  const has = count(after.els);
  // From the end: of several equal elements the later ones count as the new ones (pages append dialogs and rows).
  const extra = new Map<string, number>();
  for (const [k, n] of has) if (n > (had.get(k) ?? 0)) extra.set(k, n - (had.get(k) ?? 0));
  const fresh = new Set<number>();
  for (let i = after.els.length - 1; i >= 0; i--) {
    const e = after.els[i]!;
    const left = extra.get(key(e)) ?? 0;
    if (left > 0) { fresh.add(e.id); extra.set(key(e), left - 1); }
  }
  let gone = 0;
  for (const [k, n] of had) gone += Math.max(0, n - (has.get(k) ?? 0));
  const newPage = before.url_path !== after.url_path || (after.els.length > 0 && fresh.size > after.els.length * 0.6);
  return { fresh, gone, newPage };
}

/**
 * The `{{snapshot}}` table for the explorer (training), cut to what it can act on and to a hard size budget. Same
 * line format and the SAME element ids as toTable() (validation and the step saver use the full snapshot on the
 * server). Deterministic trim order:
 *   1. drop shape-only text (`<para len=…>`: nothing the AI can read or act on), unless it is a draggable item (`drag`);
 *   2. labels capped per role (links 60, text 80 chars);
 *   3. the same (role, label) again as link / text / button / tab: dropped after the first;
 *   4. a run of more than RUN_KEEP links / texts in a row (no field, button or heading between): the first RUN_KEEP
 *      + one "+K more like these" line;
 *   5. still over `maxChars`: texts from the end, then links from the end, then buttons / tabs / headings / errors
 *      from the end, then fields from the end.
 * Fields, buttons, tabs, errors and headings are kept before anything else; fields longest. Never text_hashes, never values.
 *
 * PRIORITY rows = elements inside an open dialog / top layer (`layer`) and elements that are new since the last
 * action (`delta.fresh`). They are listed FIRST, are never part of (3) or (4) against the static page, and (5) cuts
 * every other row before the first priority row: a dialog the page appends at the end of <body> (Gmail compose) is
 * never lost to page chrome. With `delta`, one line says what the last action changed.
 */
export function toBudgetTable(s: Snapshot, maxChars = EXPLORER_TABLE_CHARS, delta?: PageDelta, full = false): { text: string; sent: number; total: number } {
  const total = s.els.length;
  const fresh = delta && !delta.newPage ? delta.fresh : undefined;
  const cap = (el: SnapEl): SnapEl => {
    if (full) return el; // quality mode (Q3): no label cut
    const n = LABEL_MAX[el.role];
    return n && el.label && el.label.length > n ? { ...el, label: `${el.label.slice(0, n - 1)}…` } : el;
  };
  const lineOf = (el: SnapEl) => toTable({ ...s, els: [el] }).split("\n")[1]! + (fresh?.has(el.id) ? " new" : "");
  const seen = new Set<string>();
  type Row = { id: number; role: Role; line: string; note?: boolean; pri: boolean; layer?: boolean };
  const rows: Row[] = [];
  let runLen = 0;
  let runHidden: number[] = [];
  const flush = () => {
    if (runHidden.length) rows.push({ id: runHidden[0]!, role: "link", note: true, pri: false,
      line: `(+${runHidden.length} more links / texts like these, ids ${runHidden[0]}–${runHidden[runHidden.length - 1]}; search or filter to narrow)` });
    runHidden = [];
    runLen = 0;
  };
  // FAST-LEARN C6: the normal table sends the part on screen; what lies wholly outside the viewport is cut to one short line
  // (controls: id, role, short label; texts / links / headings: a count). Same ids, so an act on it still works; the
  // re-ask and quality mode (`full`, a larger budget) send everything.
  const visibleOnly = !full && maxChars <= EXPLORER_TABLE_CHARS;
  const offControls: string[] = [];
  let offTexts = 0;
  for (const raw of s.els) {
    if (raw.role === "text" && raw.label === undefined && !raw.drag) continue; // (1) (a draggable item stays: the AI can DRAG it)
    const el = cap(raw); // (2)
    const pri = el.layer === true || fresh?.has(el.id) === true;
    if (visibleOnly && el.off && !pri && el.role !== "error") {
      if (el.role === "text" || el.role === "link" || el.role === "heading") { offTexts++; continue; }
      const l = el.label === undefined ? "" : ` ${q(el.label.length > OFF_LABEL ? `${el.label.slice(0, OFF_LABEL - 1)}…` : el.label)}`;
      offControls.push(`[${el.id}] ${el.role}${l}`);
      continue;
    }
    if (el.role === "link" || el.role === "text" || el.role === "button" || el.role === "tab") {
      const k = `${pri ? 1 : 0}\u0000${el.role}\u0000${el.label ?? ""}`;
      if (!full && el.label !== undefined && seen.has(k)) continue; // (3)
      seen.add(k);
    }
    if (pri) { rows.push({ id: el.id, role: el.role, line: lineOf(el), pri, layer: el.layer }); continue; }
    const repeatable = el.role === "link" || el.role === "text";
    if (!repeatable) flush();
    else if (!full && ++runLen > RUN_KEEP) { runHidden.push(el.id); continue; } // (4)
    rows.push({ id: el.id, role: el.role, line: lineOf(el), pri });
  }
  flush();
  // (5) tiers: a field is cut last (a long list of row buttons before a chat app's message box must not push it out, L3).
  const tierOf = (role: Role) => role === "text" || role === "link" ? role : FIELD_ROLES.has(role) ? "field" : "other";
  const head = tableHead(s);
  let size = rows.reduce((n, r) => n + r.line.length + 1, head.length + 400);
  const drop = new Set<number>();
  let cut = 0;
  for (const pri of [false, true]) { // (5): the static page first, the dialog / new elements last
    for (const tier of ["text", "link", "other", "field"] as const) {
      for (let i = rows.length - 1; i >= 0 && size > maxChars; i--) {
        const r = rows[i]!;
        if (r.pri !== pri || drop.has(i) || tierOf(r.role) !== tier) continue;
        drop.add(i);
        size -= r.line.length + 1;
        if (!r.note) cut++;
      }
    }
  }
  const keep = rows.filter((_, i) => !drop.has(i));
  const first = keep.filter((r) => r.pri);
  const rest = keep.filter((r) => !r.pri);
  const lines = [head];
  if (delta) {
    lines.push(delta.newPage ? "since your last action: this is another page."
      : delta.fresh.size ? `since your last action: ${delta.fresh.size} new element(s) appeared (marked "new")${delta.gone ? `, ${delta.gone} went away` : ""}. Your action worked; act on the new elements.`
      : delta.gone ? `since your last action: nothing new appeared, ${delta.gone} element(s) went away.`
      : "since your last action: nothing on the page changed.");
  }
  if (first.length) {
    const layer = first.some((r) => r.layer);
    lines.push(layer ? "open dialog / new elements (on top of the page; act here first):" : "new elements:", ...first.map((r) => r.line));
    if (rest.length) lines.push("rest of the page:");
  }
  lines.push(...rest.map((r) => r.line));
  if (cut) lines.push(`(+${cut} more elements not shown: page too long; search or filter to narrow)`);
  if (offControls.length || offTexts) {
    const shown = offControls.slice(0, OFF_KEEP).join(", ");
    const more = offControls.length - OFF_KEEP;
    lines.push(`off-screen (scroll down or up to see them; the ids work as they are)${offControls.length ? `: ${shown}${more > 0 ? `, (+${more} more controls)` : ""}` : ""}${offTexts ? `${offControls.length ? "; " : ": "}${offTexts} texts / links not shown` : ""}`);
  }
  return { text: lines.join("\n"), sent: keep.filter((r) => !r.note).length + Math.min(offControls.length, OFF_KEEP), total };
}

/**
 * One snapshot of a page and its child frames (same-origin ones; the extension decides which). Ids are
 * frame-scoped: element `i` of part `k` gets id `starts[k] + i`, so the server and the AI see one table. A child
 * frame with no elements is left out. With the top frame only, the top snapshot comes back as it is (same page_sig).
 * page_sig = hash of the top signature + the sorted child signatures: a page whose frame changes its controls is
 * another page.
 */
export function mergeFrames(parts: readonly Snapshot[]): { snapshot: Snapshot; starts: (number | undefined)[] } {
  const [top] = parts;
  if (!top) throw new Error("no frame");
  const used = parts.map((p, k) => k === 0 || p.els.length > 0);
  if (used.filter(Boolean).length === 1) return { snapshot: top, starts: parts.map((_, k) => (k === 0 ? 0 : undefined)) };
  const els: SnapEl[] = [];
  const starts = parts.map((p, k) => {
    if (!used[k]) return undefined;
    const start = els.length;
    for (const e of p.els) els.push({ ...e, id: start + e.id });
    return start;
  });
  const sigs = parts.filter((_, k) => k > 0 && used[k]).map((p) => p.page_sig).sort();
  return {
    snapshot: {
      page_sig: fnv64([top.page_sig, ...sigs].join("\n")),
      url_path: top.url_path,
      els,
      text_hashes: [...new Set(parts.flatMap((p) => p.text_hashes))].sort(),
    },
    starts,
  };
}
