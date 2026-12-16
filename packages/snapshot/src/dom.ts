// Thin adapter: DOM-like node -> SnapNode. Structural types only, so a real DOM Element fits
// without this package importing DOM types. Field values are read only as "non-empty?" (R3).
import type { SnapNode } from "./core.ts";
import { mayPressEnterOn } from "@orchesh/shared";
import { isStableKey } from "./stable.ts";

export interface DomLike {
  nodeType: number;
  nodeValue: string | null;
  textContent: string | null;
  tagName?: string;
  childNodes: ArrayLike<DomLike>;
  shadowRoot?: { childNodes: ArrayLike<DomLike> } | null;
  getAttribute?(name: string): string | null;
  /** `title`: the document's <title> (live run 8: the extraction reader's "Page title" source). */
  ownerDocument?: { getElementById(id: string): DomLike | null; title?: string } | null;
  labels?: ArrayLike<DomLike> | null;
  value?: string;
  type?: string;
  form?: { querySelector?(selector: string): unknown; getAttribute?(name: string): string | null } | null;
  checked?: boolean;
  disabled?: boolean;
  /** Live run 4: a read-only `<textarea>` (an encyclopedia site's "View source" box when editing is blocked). */
  readOnly?: boolean;
  files?: { length: number } | null;
  selectedIndex?: number;
  options?: ArrayLike<{ text: string; value: string }>;
  isContentEditable?: boolean;
  previousElementSibling?: DomLike | null;
  parentElement?: DomLike | null;
  closest?(selector: string): DomLike | null;
  querySelector?(selector: string): DomLike | null;
  querySelectorAll?(selector: string): ArrayLike<DomLike>;
}

const ELEMENT = 1;
const TEXT = 3;

/**
 * Live run 4 (article-edit): a text box that takes no typing: a read-only `<textarea>`, or a rich box / ARIA text box marked
 * `aria-readonly="true"`. Shown as state "disabled", so the explorer does not try to TYPE there and says why. A read-only
 * `<input>` is not counted: date and list pickers set it and open on a click.
 */
const readOnlyBox = (el: DomLike, tag: string, role: string): boolean =>
  (tag === "textarea" && el.readOnly === true)
  || ((tag === "textarea" || el.isContentEditable === true || role === "textbox" || role === "searchbox") && el.getAttribute?.("aria-readonly") === "true");
const ATTRS = [
  "role", "type", "class", "id", "name", "for", "href", "hidden", "aria-hidden", "aria-invalid",
  "aria-disabled", "autocomplete", "contenteditable", "aria-modal", "aria-checked", "aria-selected", "draggable",
] as const;
/** Nodes whose children or text are the field value. */
export const VALUE_TAGS = new Set(["input", "textarea", "select"]);
/** ARIA widgets whose text is the field value (custom dropdowns, rich text boxes). Their options are read apart. */
export const VALUE_ROLES = new Set(["textbox", "searchbox", "combobox", "listbox"]);
export const roleAttr = (n: DomLike) => (n.getAttribute?.("role") ?? "").trim().split(/\s+/)[0] ?? "";

/** Text of a node, skipping any nested field (a wrapping <label> must not leak a textarea/select or an ARIA widget's value). */
function safeText(n: DomLike): string {
  if (n.nodeType === TEXT) return n.nodeValue ?? "";
  if (n.nodeType !== ELEMENT || VALUE_TAGS.has((n.tagName ?? "").toLowerCase()) || n.isContentEditable || VALUE_ROLES.has(roleAttr(n))) return "";
  return Array.from(n.childNodes, safeText).join(" ");
}

const kids = (n: DomLike) => [...Array.from(n.childNodes), ...Array.from(n.shadowRoot?.childNodes ?? [])];
const squash = (s: string) => s.replace(/[\s\u200b]+/g, " ").trim();

/** `role=option` elements under `n` (an ARIA listbox is often a popup elsewhere in the page: see ariaOptions). */
function optionEls(n: DomLike, out: DomLike[] = []): DomLike[] {
  for (const c of kids(n)) {
    if (c.nodeType !== ELEMENT) continue;
    if (roleAttr(c) === "option") out.push(c);
    else optionEls(c, out);
  }
  return out;
}
const optionText = (o: DomLike) => squash(o.getAttribute?.("aria-label") || safeText(o));

/** Options of an ARIA combobox / listbox: its own, plus those of the listbox it names (aria-controls / aria-owns). Static texts (V4). */
function ariaOptions(el: DomLike): DomLike[] {
  const ids = [el.getAttribute?.("aria-controls"), el.getAttribute?.("aria-owns")].join(" ").split(/\s+/).filter(Boolean);
  const out = optionEls(el);
  for (const id of ids) {
    const t = el.ownerDocument?.getElementById(id);
    if (t) optionEls(t, out);
  }
  return out;
}

/** Shown text of an ARIA combobox / textbox (the chosen option or the typed text), without its popup options. */
function shownText(n: DomLike): string {
  if (n.nodeType === TEXT) return n.nodeValue ?? "";
  if (n.nodeType !== ELEMENT || VALUE_TAGS.has((n.tagName ?? "").toLowerCase())) return "";
  const r = roleAttr(n);
  if (r === "listbox" || r === "option") return "";
  return kids(n).map(shownText).join(" ");
}

function labelOf(el: DomLike, tag: string): string | undefined {
  const attr = (a: string) => el.getAttribute?.(a)?.trim() || undefined;
  const by = attr("aria-labelledby");
  const fromBy = by && el.ownerDocument
    ? by.split(/\s+/).map((id) => { const t = el.ownerDocument?.getElementById(id); return t ? safeText(t) : ""; }).join(" ").trim()
    : "";
  const fromLabels = el.labels ? Array.from(el.labels, safeText).join(" ").trim() : "";
  const type = (attr("type") ?? "").toLowerCase();
  // An <input type=submit|button|reset> caption is its value attribute: page text, not user data.
  const caption = tag === "input" && (type === "submit" || type === "button" || type === "reset") ? attr("value") : undefined;
  return fromBy || attr("aria-label") || fromLabels || caption || attr("placeholder") || attr("title") || attr("alt") || undefined;
}

// Label fallbacks ported from the owner's flowprint extension (content/lib/labels.js: inner name :168, previous
// sibling :92, container :85-91), on Orchesh's safeText (never innerText: a nested field's value must not leak, R2/R3).
const NAMED_ROLES = new Set(["button", "link", "tab", "menuitem"]);
const SIBLING_MAX = 60;

/** Icon name from `data-icon` markup: "send", "wds-ic-send-filled" -> "send" (a chat app's Send button, L3). */
const iconWord = (v: string | null | undefined) =>
  v?.trim().replace(/^(wds-)?ic-/, "").replace(/-(filled|outlined?|refreshed)$/, "").replace(/[-_]+/g, " ").trim() || undefined;

/**
 * Name of an icon-only button / link: the first inner `alt`, `aria-label`, `title` or `data-icon` name (page markup,
 * not text content).
 */
function innerName(n: DomLike, depth = 0): string | undefined {
  if (depth > 4) return undefined;
  for (const c of kids(n)) {
    if (c.nodeType !== ELEMENT) continue;
    const own = ["alt", "aria-label", "title"].map((a) => c.getAttribute?.(a)?.trim()).find(Boolean) || iconWord(c.getAttribute?.("data-icon"));
    const got = own || innerName(c, depth + 1);
    if (got) return got;
  }
  return undefined;
}

/**
 * List / grid rows a site makes clickable with no control role (a chat app's chat list and search results:
 * `role=listitem|row|gridcell` with `tabindex` / `aria-selected`, the chat name in a `span[title]`).
 */
const ROW_ROLES = new Set(["row", "gridcell", "listitem"]);
const ROW_DEPTH = 10;

/**
 * Tags never taken as a pointer row: native controls and labels (their own rules name them), the page roots, and
 * nodes the snapshot skips. Idea from browser-use `buildDomTree.js` (MIT: `cursor: pointer` marks an interactive
 * element); no code copied. The adapter cannot see click handlers, so the caller's `isPointer` says "this element
 * sets cursor:pointer itself" (its parent does not: the cursor is inherited).
 */
const PLAIN_NOT = new Set([...VALUE_TAGS, "button", "label", "summary", "option", "body", "html", "svg", "img"]);

/** First inner `title` (page markup, e.g. a chat name), else the first inner `aria-label`, of a row. Never text content. */
function rowName(n: DomLike): string | undefined {
  const find = (c: DomLike, a: string, depth: number): string | undefined => {
    if (depth > ROW_DEPTH) return undefined;
    for (const k of kids(c)) {
      if (k.nodeType !== ELEMENT || VALUE_TAGS.has((k.tagName ?? "").toLowerCase())) continue;
      const got = k.getAttribute?.(a)?.trim() || find(k, a, depth + 1);
      if (got) return got;
    }
    return undefined;
  };
  return find(n, "title", 0) ?? find(n, "aria-label", 0);
}

/** A text field with no label of its own: the short text of the element just before it ("Subject" <input>). */
function siblingLabel(el: DomLike): string | undefined {
  const prev = el.previousElementSibling;
  if (!prev || VALUE_TAGS.has((prev.tagName ?? "").toLowerCase())) return undefined;
  const t = squash(safeText(prev));
  return t && t.length < SIBLING_MAX ? t : undefined;
}

// Form-field containers and the label-like elements inside them (flowprint labels.js:9-10).
const CONTAINER_SEL = '[class*="form-group"], [class*="form-field"], [class*="field"], mat-form-field, [class*="control"], [class*="input-group"]';
const LABEL_SEL = 'label, [class*="label"], mat-label, legend';
const FIELD_SEL =
  'input:not([type=hidden i]):not([type=submit i]):not([type=button i]):not([type=reset i]):not([type=image i]), select, textarea, ' +
  '[contenteditable]:not([contenteditable=false i]), [role=textbox], [role=searchbox], [role=combobox]';

/**
 * A text field with no label of its own and no text before it: the label-like element of the form-field container
 * around it (DECISIONS_LOG D-114). The search starts at the parent (an input with class "form-control" matches
 * the container list by itself) and the container must hold exactly one field: in a group of fields the first label
 * would name them all.
 */
function containerLabel(el: DomLike): string | undefined {
  const box = el.parentElement?.closest?.(CONTAINER_SEL);
  if (!box || (box.querySelectorAll?.(FIELD_SEL).length ?? 0) !== 1) return undefined;
  const lab = box.querySelector?.(LABEL_SEL);
  if (!lab || lab === el) return undefined;
  const t = squash(safeText(lab)).replace(/\s*[*:：]+$/, ""); // a required marker is punctuation, not a name
  return t && t.length < SIBLING_MAX ? t : undefined;
}

/** Site-written ids a control can be keyed by, in order (specs/SPEC-1-flowprint.md milestone 3). */
const KEY_ATTRS = ["data-testid", "id", "name"] as const;
/** A key is a short plain token (the trust-boundary schemas check the same shape). */
const KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** First stable one of `data-testid`, `id`, `name`; undefined when none is (DECISIONS_LOG D-150). */
function stableKey(el: DomLike): string | undefined {
  for (const a of KEY_ATTRS) {
    const v = el.getAttribute?.(a)?.trim();
    if (v && KEY_RE.test(v) && isStableKey(v)) return v;
  }
  return undefined;
}

function isFilled(el: DomLike, tag: string): boolean {
  const type = (el.getAttribute?.("type") ?? "").toLowerCase();
  if (type === "checkbox" || type === "radio") return el.checked === true;
  if (type === "file") return (el.files?.length ?? 0) > 0;
  if (tag === "select") {
    const i = el.selectedIndex ?? -1;
    const v = i >= 0 ? el.options?.[i]?.value ?? "" : "";
    return i > 0 || (i === 0 && !/^(|-1|0|\?.*)$/.test(v));
  }
  if (el.isContentEditable) return (el.textContent ?? "").trim().length > 0;
  return (el.value ?? "").length > 0;
}

export interface Box { left: number; right: number }

/**
 * D-rev35: the side of a list / log item by geometry only: "out" when it is right-aligned in its container (its left
 * edge is past the container's mid-line, or its right gap is much smaller than its left gap), "in" when left-aligned
 * (the mirror), else undefined (centered, full width, or no width). `rtl`: the region reads right to left, so the sides
 * swap. No text, no word list, no site rule.
 */
export function dirOfRects(item: Box, box: Box, rtl = false): "in" | "out" | undefined {
  const w = box.right - box.left;
  if (!(w > 0) || !(item.right > item.left)) return undefined;
  const leftGap = item.left - box.left;
  const rightGap = box.right - item.right;
  const mid = box.left + w / 2;
  const skew = ((leftGap - rightGap) / w) * (rtl ? -1 : 1);
  const past = rtl ? item.right <= mid : item.left >= mid;
  const before = rtl ? item.left >= mid : item.right <= mid;
  // A wide bubble in a narrow region (360px) is still lopsided: a tenth of the width is enough.
  if (past || skew > 0.1) return "out";
  if (before || skew < -0.1) return "in";
  return undefined;
}

/**
 * D-rev37: the box that is judged for a list / log item: its BUBBLE, the highest box on the way up from the text to the
 * region that is still narrower than 90% of the region. A timestamp inside an incoming bubble is lower, a full-width row
 * (a chat app nests several of them) is higher: neither is judged. `chainUp` = the boxes from the text element up to the
 * region's child. None narrow = the item spans the region: no side.
 */
export function bubbleBox(chainUp: readonly Box[], region: Box): Box | undefined {
  const w = region.right - region.left;
  let best: Box | undefined;
  for (const b of chainUp) if (b.right > b.left && b.right - b.left <= w * 0.9) best = b;
  return best;
}

/**
 * Converts a DOM-like tree for `snapshot()`. `isHidden` lets the content script pass a
 * computed-style check: `true` = not rendered (the whole subtree is skipped), `"self"` = this element is not shown
 * but a child may be (`visibility:hidden` parent of a `visibility:visible` child). `isPointer` (optional, computed
 * style) = this element sets `cursor:pointer` itself: a list / grid row or cell with a markup name becomes a row
 * button. Refs point
 * back to the source nodes.
 */
export function fromDom(
  el: DomLike,
  isHidden?: (el: DomLike) => boolean | "self",
  isPointer?: (el: DomLike) => boolean,
  /** D-rev35: the side of an element that holds its own text in a list / log / scrolling region (geometry, see dirOfRects). */
  dirOf?: (el: DomLike) => { dir?: "in" | "out"; reg: string } | undefined,
  /** FAST-LEARN C6: the element's box lies wholly outside the viewport (geometry only, no word): the explorer table lists it short. */
  isOff?: (el: DomLike) => boolean,
): SnapNode<DomLike> {
  const tag = (el.tagName ?? "").toLowerCase();
  const attrs: Record<string, string | undefined> = {};
  for (const a of ATTRS) {
    const v = el.getAttribute?.(a);
    if (v != null) attrs[a] = v;
  }
  const role = roleAttr(el);
  // An ARIA widget (not a native field) whose text is its value: no text, no children; options and "filled?" only.
  const aria = !VALUE_TAGS.has(tag) && el.isContentEditable !== true && VALUE_ROLES.has(role);
  const valueBearing = VALUE_TAGS.has(tag) || el.isContentEditable === true || aria;
  let text = "";
  const children: SnapNode<DomLike>[] = [];
  if (!valueBearing) {
    for (const c of kids(el)) {
      if (c.nodeType === TEXT) text += ` ${c.nodeValue ?? ""}`;
      else if (c.nodeType === ELEMENT) children.push(fromDom(c, isHidden, isPointer, dirOf, isOff));
    }
  }
  let label = labelOf(el, tag);
  let iconName = false;
  if (!label) {
    const type = (attrs.type ?? "text").toLowerCase();
    const textField = tag === "textarea" || tag === "select" || el.isContentEditable === true || role === "textbox" || role === "searchbox" || role === "combobox"
      || (tag === "input" && !["hidden", "checkbox", "radio", "file", "submit", "button", "reset", "image"].includes(type));
    if (textField) label = siblingLabel(el) ?? containerLabel(el);
    else if ((tag === "button" || (tag === "a" && attrs.href !== undefined) || NAMED_ROLES.has(role)) && !squash(safeText(el))) {
      label = innerName(el);
      iconName = label !== undefined;
    }
  }
  // A focusable list / grid row: a button named by its markup (core keeps it only when it holds no other control).
  const focusable = el.getAttribute?.("tabindex") != null || el.getAttribute?.("aria-selected") != null;
  // A list / grid row or cell that sets cursor:pointer itself (SPEC-3 M12, reach bench: the chat app's chat cell holds
  // the click handler inside the focusable row): a row button too, named the same way (markup only, never text
  // content). The row around it then holds a control and stays plain. Only row roles: a pointer card with no role
  // would hide its text behind one markup name.
  const pointer = () => !PLAIN_NOT.has(tag) && el.isContentEditable !== true && !(tag === "a" && attrs.href !== undefined)
    && isPointer?.(el) === true;
  const row = ROW_ROLES.has(role) && (focusable || pointer()) && !!(label ??= rowName(el));
  const hid = isHidden?.(el);
  const node: SnapNode<DomLike> = { tag, attrs, text, children, ref: el, label, hidden: hid === true };
  if (row) node.row = true;
  if (isOff?.(el) === true) node.off = true;
  // CORE3-A2: a search control by markup: input[type=search], role=searchbox, or inside a role=search landmark.
  if ((tag === "input" && (attrs.type ?? "").toLowerCase() === "search") || role === "searchbox" || el.closest?.('[role="search"]')) node.search = true;
  // CORE3-B5: the shared Enter rule, asked of this box now (the server's direct search reads the answer from the snapshot).
  if (node.search) node.enter = mayPressEnterOn({ isInput: tag === "input", type: el.type ?? (attrs.type ?? "text").toLowerCase(), formHasPassword: !!el.form?.querySelector?.('input[type="password"]') });
  if (node.search) { const action = el.form?.getAttribute?.("action"); if (action) node.action = action; }
  if (hid === "self") node.hiddenSelf = true;
  if (dirOf && !valueBearing && squash(text)) { const d = dirOf(el); if (d) { if (d.dir) node.dir = d.dir; node.reg = d.reg; } }
  if (iconName) node.iconName = true;
  if (!label) {
    const key = stableKey(el);
    if (key) node.key = key;
  }
  if (tag === "dialog" && el.getAttribute?.("open") != null) node.layer = true;
  if (valueBearing || tag === "button") node.disabled = el.disabled === true || readOnlyBox(el, tag, role);
  if (valueBearing && !aria) node.filled = isFilled(el, tag);
  if (tag === "select" && el.options) {
    node.options = Array.from(el.options, (o) => o.text);
    const i = el.selectedIndex ?? -1;
    if (node.filled && i >= 0) node.selected = el.options[i]?.text;
  } else if (role === "combobox" || role === "listbox") {
    const opts = ariaOptions(el);
    if (opts.length > 0) { node.options = opts.map(optionText); node.ariaOptions = true; }
    if (aria) {
      // listbox: the option marked selected; combobox: the text it shows. Shown only when static (V4, in snapshot()).
      const chosen = role === "listbox" ? opts.find((o) => o.getAttribute?.("aria-selected") === "true") : undefined;
      const shown = squash(role === "listbox" ? (chosen ? optionText(chosen) : "") : shownText(el));
      node.filled = shown.length > 0;
      if (shown) node.selected = shown;
    }
  } else if (aria) {
    node.filled = squash(shownText(el)).length > 0; // ARIA textbox / searchbox
  }
  return node;
}
