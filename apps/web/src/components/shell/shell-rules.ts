/**
 * Pure rules of the app shell (M4 W3/W6): how loud the extension status is, when focus left a menu, and the token
 * number format. No React, no browser: unit-tested in shell-rules.test.ts. U9 (D-165): the right panel and its rules
 * (showPanel, nowPlace, pageHasPanel) are gone.
 */

/** 1240000 -> { value: "1.24", unit: "m" }. */
export function tokens(n: number): { value: string; unit: "" | "k" | "m" } {
  if (n >= 1_000_000) return { value: (n / 1_000_000).toFixed(2), unit: "m" };
  if (n >= 1_000) return { value: (n / 1_000).toFixed(1), unit: "k" };
  return { value: String(n), unit: "" };
}

/**
 * Review fix 10: focus moved to something outside a menu (`next` = the focusout's relatedTarget). null (a click on
 * plain text in the menu, or focus left the page) is not "left": the outside-click handler covers a click elsewhere.
 */
export const focusLeft = (box: { contains: (n: Node | null) => boolean }, next: EventTarget | null): boolean =>
  !!next && !box.contains(next as Node);

/**
 * D-rev18: a document-level Esc handler (the chat list, the header popover) acts only when no other control used the
 * key (`defaultPrevented`) and focus is inside one of its boxes (the list or popover, and the button that opens it).
 */
export function escapeIsOurs(
  e: { key: string; defaultPrevented: boolean },
  active: Node | null,
  boxes: readonly ({ contains: (n: Node | null) => boolean } | null | undefined)[],
): boolean {
  if (e.key !== "Escape" || e.defaultPrevented || !active) return false;
  return boxes.some((b) => !!b && b.contains(active));
}

/**
 * W6: how loud the extension status is. "ok" = a small dot in the rail; "connecting" = a quiet dot too (it is not
 * broken yet); "broken" = a one-line banner at the top of the main column; "none" = nothing checked yet.
 * `said` is one of the EXT_LINK_TERMS lines (lib/tell-extension.ts); the two quiet lines are passed in so this
 * module does not import the browser-only extension code.
 */
export type ExtLevel = "none" | "ok" | "connecting" | "broken";
export function extLevel(said: string, quiet: { connected: string; connecting: string }): ExtLevel {
  if (!said) return "none";
  if (said === quiet.connected) return "ok";
  if (said === quiet.connecting) return "connecting";
  return "broken";
}
