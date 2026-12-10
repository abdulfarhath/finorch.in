// D-choices (incident 01a25e4a): CHOOSE = pick the option whose label is the owner's answer, by code. The AI names
// only the value (`session.x`) and one element of the choice: the field (a menu button, a combobox), or any item of
// the group (a radio, a menu item). Code finds the group, opens it when it is closed, and clicks the item whose label
// equals the value (case and spaces do not count). Works for a menu (button + role=menu with menuitemradio /
// menuitemcheckbox / menuitem), a radio group (native or ARIA) and a lone option list. A native <select> and an ARIA
// listbox / combobox keep their own paths in execute.ts (select / ariaSelect). The value and the labels are compared
// here only; nothing of either leaves the page (R2). DOM-generic (no instanceof on page globals): the bench runs the
// same code on jsdom with its own `shown` and `press`.

import { gateOfControl } from "@orchesh/snapshot";

export interface ChooseDeps {
  /** Is the element shown (laid out, not hidden)? */
  shown(el: Element): boolean;
  /** One real-looking click on the element. */
  press(el: Element): void;
  /** Wait until the page reacted (a popup opened, a pick took). */
  settle(ok: () => boolean, ms: number): Promise<boolean>;
  /** Is this item a gate control (Submit, Pay, File with DSC ...)? Such an item is the owner's, never clicked here (R4). */
  isGate(el: Element): boolean;
}

export type ChooseResult = "ok" | "no_match" | "gate";

const OPEN_MS = 1500;
const PICK_MS = 1000;
const squash = (s: string) => s.replace(/[\s\u200b]+/g, " ").trim().toLowerCase();
const roleOf = (el: Element) => (el.getAttribute("role") ?? "").trim().split(/\s+/)[0] ?? "";
const tag = (el: Element) => el.tagName.toLowerCase();
const isNativeRadio = (el: Element) => tag(el) === "input" && ["radio", "checkbox"].includes((el.getAttribute("type") ?? "").toLowerCase());

// A plain `menuitem` is an ACTION (an "Actions" menu: Preview, Submit, File), not a choice: never picked by CHOOSE.
const ITEM_ROLES = new Set(["menuitemradio", "menuitemcheckbox", "option", "radio", "checkbox", "switch"]);
const ITEM_SEL = "[role=menuitemradio],[role=menuitemcheckbox],[role=option],[role=radio],[role=checkbox],[role=switch]";
const GROUP_SEL = "[role=menu],[role=menubar],[role=listbox],[role=radiogroup],[role=group],fieldset";
/** A choice item: an ARIA item role or a native radio / checkbox. */
export const isChoiceItem = (el: Element) => ITEM_ROLES.has(roleOf(el)) || isNativeRadio(el);

/** The label of a choice item: aria-label, the native input's <label>, else its own text. */
export function itemLabel(el: Element): string {
  const aria = el.getAttribute("aria-label");
  if (aria) return squash(aria);
  if (isNativeRadio(el)) {
    const labels = (el as HTMLInputElement).labels;
    const t = labels ? Array.from(labels, (l) => l.textContent ?? "").join(" ") : "";
    return squash(t || el.closest("label")?.textContent || "");
  }
  return squash(el.textContent ?? "");
}

/**
 * R4: an item whose own label names a gate (Submit, Pay, File, Sign ...) is judged like a button, whatever its role: a
 * menu item or radio "Submit" is never clicked by CHOOSE. The caller's own control rule is applied too (`ChooseDeps`).
 */
export function itemIsGate(el: Element, rule: (e: Element) => boolean): boolean {
  const own = (el.getAttribute("aria-label") || (isNativeRadio(el) ? itemLabel(el) : el.textContent) || "").trim().slice(0, 200);
  return rule(el) || gateOfControl("button", own, false, true) !== undefined;
}

const checked = (el: Element) => (isNativeRadio(el) ? (el as HTMLInputElement).checked === true
  : el.getAttribute("aria-checked") === "true" || el.getAttribute("aria-selected") === "true");

/** The elements a popup opener names (aria-controls / aria-owns). */
function named(el: Element): Element[] {
  const doc = el.ownerDocument;
  const ids = `${el.getAttribute("aria-controls") ?? ""} ${el.getAttribute("aria-owns") ?? ""}`.split(/\s+/).filter(Boolean);
  return ids.map((id) => doc.getElementById(id)).filter((x): x is HTMLElement => x !== null);
}

/** Opens a popup of choices: aria-haspopup (not "false"), or it names a menu / listbox. */
export const isOpener = (el: Element) => {
  const pop = el.getAttribute("aria-haspopup");
  return (pop !== null && pop !== "false") || named(el).some((n) => ["menu", "listbox"].includes(roleOf(n)));
};

/** The items of the group `el` belongs to (an item) or opens (an opener). `shown` filters popup items. */
export function groupItems(el: Element, shown: (e: Element) => boolean): Element[] {
  if (tag(el) === "input" && (el.getAttribute("type") ?? "").toLowerCase() === "radio") {
    const name = el.getAttribute("name");
    const scope: ParentNode = (el as HTMLInputElement).form ?? el.ownerDocument;
    return name ? Array.from(scope.querySelectorAll("input[type=radio]")).filter((r) => r.getAttribute("name") === name) : [el];
  }
  if (isChoiceItem(el)) {
    const group = el.parentElement?.closest(GROUP_SEL) ?? el.parentElement;
    return group ? Array.from(group.querySelectorAll(ITEM_SEL)) : [el];
  }
  // An opener: the items of the popup it names; with no popup named, the one popup of choices shown on the page, and
  // only while this opener says it is open (an unrelated menu shown elsewhere is never used).
  const pops = named(el);
  if (pops.length) return pops.flatMap((n) => Array.from(n.querySelectorAll(ITEM_SEL))).filter(shown);
  if (el.getAttribute("aria-expanded") !== "true") return [];
  const open = Array.from(el.ownerDocument.querySelectorAll("[role=menu],[role=listbox]")).filter(shown);
  return open.length === 1 ? Array.from(open[0]!.querySelectorAll(ITEM_SEL)).filter(shown) : [];
}

/**
 * Picks the item labelled `want` in the choice of `el`. "ok" once the pick took (the item is checked, the popup closed,
 * or the opener now shows the label); "no_match" when there is no such item, it is disabled, or nothing took.
 */
export async function choose(el: Element, want: string, d: ChooseDeps): Promise<ChooseResult> {
  const goal = squash(want);
  if (!goal) return "no_match";
  if (el.getAttribute("aria-disabled") === "true" || (el as HTMLInputElement).disabled === true) return "no_match";
  const opener = isChoiceItem(el) ? null : el;
  if (!opener && !isChoiceItem(el)) return "no_match";
  if (opener && !isOpener(opener)) return "no_match";
  let items = groupItems(el, d.shown);
  if (opener && items.length === 0) {
    d.press(opener); // the popup is closed: open it
    await d.settle(() => (items = groupItems(el, d.shown)).length > 0, OPEN_MS);
  }
  const pick = items.find((i) => itemLabel(i) === goal || squash(i.getAttribute("data-value") ?? "") === goal || (isNativeRadio(i) && squash((i as HTMLInputElement).value) === goal));
  if (!pick || pick.getAttribute("aria-disabled") === "true" || (pick as HTMLInputElement).disabled === true) {
    if (opener && items.length) opener.dispatchEvent(new (el.ownerDocument.defaultView!.KeyboardEvent)("keydown", { key: "Escape", code: "Escape", bubbles: true }));
    return "no_match";
  }
  if (itemIsGate(pick, d.isGate)) {
    if (opener) opener.dispatchEvent(new (el.ownerDocument.defaultView!.KeyboardEvent)("keydown", { key: "Escape", code: "Escape", bubbles: true }));
    return "gate"; // R4: a Submit / Pay / sign item stays the owner's
  }
  if (checked(pick) && (!opener || !d.shown(pick))) return "ok"; // already the one picked
  const label = itemLabel(pick);
  d.press(pick);
  const took = await d.settle(() => checked(pick) || !pick.isConnected || (!!opener && !d.shown(pick)) || (!!opener && squash(opener.textContent ?? "").includes(label)), PICK_MS);
  return took ? "ok" : "no_match";
}
