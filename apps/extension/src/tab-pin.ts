// CORE2-5 A2 / A4 (research C5): one hands-run per browser, and the tab pin. Pure decisions for the worker
// (background.ts); no chrome.* here, so they run in `pnpm test`.
//
// - pin: the run's own tab (runs.tab_id, written once by the server from the first snapshot). A pinned run acts only in
//   that tab: when it is gone or left the allowed sites, there is no tab, never "the allowed tab used last".
// - hint: the chat's kept tab (chat_task_state.tab_id) for the chat's next run. Preferred, not binding.

/** What the worker knows of an open tab. `url`: the pending URL while it loads, else its URL. */
export type TabSeen = { id: number; url: string | undefined; lastAccessed: number };

/** The pinned tab when it is still open on an allowed site, else undefined. */
export function pinnedTab(pin: number, tab: { id?: number; url?: string } | null, allowed: (url?: string) => boolean): number | undefined {
  return tab && tab.id === pin && allowed(tab.url) ? pin : undefined;
}

/**
 * The tab an app `start` uses. `pin`: the run's own tab (a reconnect on demand of an open run): that tab or `gone`.
 * `hint`: the chat's kept tab: used when open on an allowed site (`navigate` = go to the start page in it). Else the
 * old way: `open` the start page, or the allowed tab used last, or `none`.
 */
export function startTab(o: {
  pin?: number; hint?: number; tabs: readonly TabSeen[]; allowed: (url?: string) => boolean; hasStartUrl: boolean;
}): { tab: number; navigate?: true } | { gone: true } | { open: true } | { none: true } {
  if (o.pin !== undefined) {
    const t = pinnedTab(o.pin, o.tabs.find((x) => x.id === o.pin) ?? null, o.allowed);
    return t === undefined ? { gone: true } : { tab: t };
  }
  if (o.hint !== undefined && pinnedTab(o.hint, o.tabs.find((x) => x.id === o.hint) ?? null, o.allowed) !== undefined)
    return o.hasStartUrl ? { tab: o.hint, navigate: true } : { tab: o.hint };
  if (o.hasStartUrl) return { open: true };
  const last = o.tabs.filter((t) => o.allowed(t.url)).sort((a, b) => b.lastAccessed - a.lastAccessed)[0];
  return last ? { tab: last.id } : { none: true };
}
