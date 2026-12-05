/**
 * Pure rules of the app shell (M4 W3/W4/W6): when the right panel shows, how loud the extension status is, and the
 * token number format. No React, no browser: unit-tested in shell-rules.test.ts.
 */

/** Pages drawn without the right panel (".app.two" in the design: settings, states). */
export const NO_PANEL = ["/settings", "/states"] as const;

/** 1240000 -> { value: "1.24", unit: "m" }. */
export function tokens(n: number): { value: string; unit: "" | "k" | "m" } {
  if (n >= 1_000_000) return { value: (n / 1_000_000).toFixed(2), unit: "m" };
  if (n >= 1_000) return { value: (n / 1_000).toFixed(1), unit: "k" };
  return { value: String(n), unit: "" };
}

/** Pages that may draw the right panel: not the pages in NO_PANEL, and not /runs/<id> (D-run1: one
 * column, one card; nothing repeats it at the side). */
export const pageHasPanel = (path: string): boolean =>
  !NO_PANEL.some((x) => path === x || path.startsWith(`${x}/`)) && !/^\/runs\/[^/]+$/.test(path);

/**
 * W4: the right panel shows only when something needs the user (your-turn items, site rules to confirm) or a run is
 * live (a live run on the server, or the chat on this page has just started one). Never on the pages in NO_PANEL,
 * and never on /runs/<id> (D-run1: one column, no side column).
 * Review fix 7: the panel shows what ActivityPanel draws. While the chat on this page draws its live run
 * (`localLive`), the server's live rows are hidden, and on a narrow screen (`wide` false) the chat draws inline, so
 * then only your-turn items open the panel (no empty padded aside).
 */
export function showPanel(p: { path: string; open: number; liveRuns: number; localLive: boolean; wide: boolean }): boolean {
  return pageHasPanel(p.path) && (p.open > 0 || (p.localLive ? p.wide : p.liveRuns > 0));
}

/**
 * Review fix 11: where the chat's "now" content (NowPortal) draws. `wide` null = the width check has not run yet:
 * draw nothing, so it does not mount inline and then move into the panel (its role="status" was read out twice). On a
 * wide screen of a panel page it waits for the panel's slot too; else it draws inline.
 */
export function nowPlace(p: { wide: boolean | null; panelPage: boolean; slot: boolean }): "wait" | "slot" | "inline" {
  if (p.wide === null) return "wait";
  if (!p.wide || !p.panelPage) return "inline";
  return p.slot ? "slot" : "wait";
}

/**
 * Review fix 10: focus moved to something outside a menu (`next` = the focusout's relatedTarget). null (a click on
 * plain text in the menu, or focus left the page) is not "left": the outside-click handler covers a click elsewhere.
 */
export const focusLeft = (box: { contains: (n: Node | null) => boolean }, next: EventTarget | null): boolean =>
  !!next && !box.contains(next as Node);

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
