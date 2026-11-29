/**
 * Composer keys (SPEC-2 §3.4 c), one rule set for the web order box and the extension side panel.
 * Pure: callers pass the event fields, so it runs the same with React and plain DOM events.
 */

export interface KeyLike {
  key: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  /** true while an input method (IME) is still composing; Enter then picks a word, it does not send */
  isComposing?: boolean;
}

export interface FocusLike {
  tagName: string;
  isContentEditable?: boolean;
}

/** A key pressed inside the order box: Enter sends, Shift+Enter is a new line, Esc leaves the box. */
export function boxKey(e: KeyLike): "send" | "blur" | "none" {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) return "send";
  if (e.key === "Escape") return "blur";
  return "none";
}

const FIELDS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/** A key pressed anywhere: "/" focuses the order box, unless the user is typing in another field. */
export function slashFocuses(e: KeyLike, focused: FocusLike | null): boolean {
  if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return false;
  if (!focused) return true;
  return !focused.isContentEditable && !FIELDS.has(focused.tagName.toUpperCase());
}
