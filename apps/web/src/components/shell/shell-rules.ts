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

/**
 * W4: the right panel shows only when something needs the user (your-turn items, site rules to confirm) or a run is
 * live (a live run on the server, or the chat on this page has just started one). Never on the pages in NO_PANEL,
 * and never on /runs/<id>, which draws its own right column.
 */
export function showPanel(p: { path: string; open: number; liveRuns: number; localLive: boolean }): boolean {
  const pageHasPanel = !NO_PANEL.some((x) => p.path === x || p.path.startsWith(`${x}/`)) && !/^\/runs\/[^/]+$/.test(p.path);
  return pageHasPanel && (p.open > 0 || p.liveRuns > 0 || p.localLive);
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
