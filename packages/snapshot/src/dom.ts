// Thin adapter: DOM-like node -> SnapNode. Structural types only, so a real DOM Element fits
// without this package importing DOM types. Field values are read only as "non-empty?" (R3).
import type { SnapNode } from "./core.ts";

export interface DomLike {
  nodeType: number;
  nodeValue: string | null;
  textContent: string | null;
  tagName?: string;
  childNodes: ArrayLike<DomLike>;
  shadowRoot?: { childNodes: ArrayLike<DomLike> } | null;
  getAttribute?(name: string): string | null;
  ownerDocument?: { getElementById(id: string): DomLike | null } | null;
  labels?: ArrayLike<DomLike> | null;
  value?: string;
  checked?: boolean;
  disabled?: boolean;
  files?: { length: number } | null;
  selectedIndex?: number;
  options?: ArrayLike<{ text: string; value: string }>;
  isContentEditable?: boolean;
}

const ELEMENT = 1;
const TEXT = 3;
const ATTRS = [
  "role", "type", "class", "id", "name", "for", "href", "hidden", "aria-hidden", "aria-invalid",
  "aria-disabled", "autocomplete", "contenteditable",
] as const;
/** Nodes whose children or text are the field value. */
const VALUE_TAGS = new Set(["input", "textarea", "select"]);

/** Text of a node, skipping any nested field (a wrapping <label> must not leak a textarea/select). */
function safeText(n: DomLike): string {
  if (n.nodeType === TEXT) return n.nodeValue ?? "";
  if (n.nodeType !== ELEMENT || VALUE_TAGS.has((n.tagName ?? "").toLowerCase()) || n.isContentEditable) return "";
  return Array.from(n.childNodes, safeText).join(" ");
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

/**
 * Converts a DOM-like tree for `snapshot()`. `isHidden` lets the content script pass a
 * computed-style check (e.g. `el => !el.checkVisibility()`); refs point back to the source nodes.
 */
export function fromDom(el: DomLike, isHidden?: (el: DomLike) => boolean): SnapNode<DomLike> {
  const tag = (el.tagName ?? "").toLowerCase();
  const attrs: Record<string, string | undefined> = {};
  for (const a of ATTRS) {
    const v = el.getAttribute?.(a);
    if (v != null) attrs[a] = v;
  }
  const valueBearing = VALUE_TAGS.has(tag) || el.isContentEditable === true;
  let text = "";
  const children: SnapNode<DomLike>[] = [];
  if (!valueBearing) {
    const kids = [...Array.from(el.childNodes), ...Array.from(el.shadowRoot?.childNodes ?? [])];
    for (const c of kids) {
      if (c.nodeType === TEXT) text += ` ${c.nodeValue ?? ""}`;
      else if (c.nodeType === ELEMENT) children.push(fromDom(c, isHidden));
    }
  }
  const node: SnapNode<DomLike> = { tag, attrs, text, children, ref: el, label: labelOf(el, tag), hidden: isHidden?.(el) };
  if (valueBearing || tag === "button") node.disabled = el.disabled === true;
  if (valueBearing) node.filled = isFilled(el, tag);
  if (tag === "select" && el.options) {
    node.options = Array.from(el.options, (o) => o.text);
    const i = el.selectedIndex ?? -1;
    if (node.filled && i >= 0) node.selected = el.options[i]?.text;
  }
  return node;
}
