/**
 * Pure page rules the extension and the server both apply (one copy, so the two cannot drift apart).
 * No DOM, no words: structure and numbers only.
 */

/** Input types the executor types into (and presses Enter in). */
export const INPUT_TEXT_TYPES: ReadonlySet<string> = new Set(["text", "email", "tel", "number", "search", "url", "date", "month", "time", "datetime-local"]);

/**
 * CORE3-A2: may Enter be pressed after typing in this box? Only in an `<input>` of a text type (never a message box, a
 * textarea or a rich editor: Enter there sends, D-108) and never in a form that holds a password box (a login form: R4 / D-cc1).
 * The extension asks it of the live element; the snapshot adapter asks it of the same facts and sends the answer as
 * `SnapEl.enter`, so the server's direct search (CORE3-B5) checks the very same rule.
 */
export function mayPressEnterOn(f: { isInput: boolean; type: string; formHasPassword: boolean }): boolean {
  return f.isInput && INPUT_TEXT_TYPES.has(f.type) && !f.formHasPassword;
}

/**
 * CORE3-B5: the HTTP status of the main document (the extension's `responseStatus` of the navigation entry) says the page
 * is not the one asked for: 401 / 403 (a sign-in wall) or a 3xx (a redirect that was not followed to a page; 304 is a cached page, so it is landed). No status
 * (an older extension, an in-page change): false, the other checks decide.
 */
export function statusNotLanded(status: number | undefined): boolean {
  return status !== undefined && (status === 401 || status === 403 || (status >= 300 && status < 400 && status !== 304));
}
