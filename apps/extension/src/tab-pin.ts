// CORE2-5 A2 / A4 (research C5): one hands-run per browser, and the tab pin. Pure decisions for the worker
// (background.ts); no chrome.* here, so they run in `pnpm test`.
//
// - pin: the run's own tab (runs.tab_id, written once by the server from the first snapshot). A pinned run acts only in
//   that tab: when it is gone or left the allowed sites, there is no tab, never "the allowed tab used last".
// - hint: the chat's kept tab (chat_task_state.tab_id) for the chat's next run. Preferred, not binding.

/** What the worker knows of an open tab. `url`: the pending URL while it loads, else its URL. */
export type TabSeen = { id: number; url: string | undefined; lastAccessed: number };

/** Second-level labels under a country code ("gov.in", "co.uk"): the base domain then has three labels. */
const SECOND_LEVEL = new Set(["co", "gov", "nic", "org", "net", "ac", "edu", "com", "res", "firm", "gen", "ind"]);

/** The base domain of a host: "web.chat-app.test" -> "chat-app.test", "services.gst.gov.in" -> "gst.gov.in". */
function baseDomain(host: string): string {
  const p = host.toLowerCase().split(".");
  const n = p.length >= 3 && p[p.length - 1]!.length === 2 && SECOND_LEVEL.has(p[p.length - 2]!) ? 3 : 2;
  return p.slice(-n).join(".");
}

/**
 * D-rev20 (review 3): two hosts are the same site: equal, one a sub-host of the other, or the same base domain. Used
 * for the pin's origin: Chrome reuses tab ids after a restart, so a tab with the pinned id on another site is not it.
 */
export function sameSite(a: string, b: string): boolean {
  const x = a.toLowerCase(), y = b.toLowerCase();
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`) || baseDomain(x) === baseDomain(y);
}

const hostOf = (url?: string) => (url && URL.canParse(url) ? new URL(url).hostname : undefined);

/**
 * The pinned tab when it is still open on an allowed site, else undefined. `origin` (runs.tab_origin, D-rev20): the
 * host the run was pinned on; the tab must still be on that site (a reused tab id after a restart is another tab).
 */
export function pinnedTab(
  pin: number, tab: { id?: number; url?: string } | null, allowed: (url?: string) => boolean, origin?: string,
): number | undefined {
  if (!tab || tab.id !== pin || !allowed(tab.url)) return undefined;
  if (origin) {
    const host = hostOf(tab.url);
    if (!host || !sameSite(host, origin)) return undefined;
  }
  return pin;
}

/**
 * D-rev20 (review 2): the failure for an act of a run that has no usable tab now. A pinned run never opens or picks
 * another tab: `tab_gone` (the server holds the run: "the tab closed"), except a sign-in page in its own tab for a
 * plain act (`away`: the run waits there, X13). null: not pinned and an OPEN, which may open the page.
 * `hadTab`: the run's view remembers a tab (it had one before).
 */
export function noTabFailure(o: { pinned: boolean; away: string | undefined; open: boolean; hadTab?: boolean; back?: boolean }): "tab_gone" | "away" | "no_page" | null {
  // Run 4: the server's OPEN `back` takes the run's own away tab back to its site (the run's link led it off): it runs.
  if (o.open && o.back && o.away !== undefined && o.hadTab) return null;
  if (o.pinned) return o.open || o.away === undefined ? "tab_gone" : "away";
  if (o.open) return null;
  if (o.away !== undefined) return "away";
  // D-rev23: the run had a tab and no allowed tab is open now (an unpinned run picks any allowed tab first): a fact,
  // `tab_gone` (the server holds it: "the tab closed"). The server may have pinned the run from its first snapshot
  // while this view has no pin. A run with no tab yet keeps `no_page` (a new run, a page still loading).
  return o.hadTab ? "tab_gone" : "no_page";
}

/**
 * D-rev20 (review 1), the busy rule: a start for another run always takes the browser (`take_over`); the extension
 * never refuses it. The server holds the old run ("waiting for the browser") when its socket closes, and its chat
 * sends its start again later. A start for the active run only reconnects (`same`).
 */
export function startKind(active: string | undefined, incoming: string): "new" | "same" | "take_over" {
  return active === undefined ? "new" : active === incoming ? "same" : "take_over";
}

/**
 * The tab an app `start` uses. `pin`: the run's own tab (a reconnect on demand of an open run): that tab or `gone`
 * (`origin`: the pin's site, D-rev20).
 * `hint`: the chat's kept tab: used when open on an allowed site (`navigate` = go to the start page in it). Else the
 * old way: `open` the start page, or the allowed tab used last, or `none`.
 */
export function startTab(o: {
  pin?: number; origin?: string; hint?: number; tabs: readonly TabSeen[]; allowed: (url?: string) => boolean; hasStartUrl: boolean;
}): { tab: number; navigate?: true } | { gone: true } | { open: true } | { none: true } {
  if (o.pin !== undefined) {
    const t = pinnedTab(o.pin, o.tabs.find((x) => x.id === o.pin) ?? null, o.allowed, o.origin);
    return t === undefined ? { gone: true } : { tab: t };
  }
  if (o.hint !== undefined && pinnedTab(o.hint, o.tabs.find((x) => x.id === o.hint) ?? null, o.allowed) !== undefined)
    return o.hasStartUrl ? { tab: o.hint, navigate: true } : { tab: o.hint };
  if (o.hasStartUrl) return { open: true };
  const last = o.tabs.filter((t) => o.allowed(t.url)).sort((a, b) => b.lastAccessed - a.lastAccessed)[0];
  return last ? { tab: last.id } : { none: true };
}

/**
 * CORE2-5 phase 2: the chat's kept tab (hint) goes to the run's start page unless it shows that page already (same
 * origin and path; a query or hash is the same page), so a chat web app is never reloaded but a portal tab left on its
 * result page goes back to the start page.
 */
export function needsNavigate(tabUrl: string | undefined, startUrl: string): boolean {
  if (!tabUrl || !URL.canParse(tabUrl) || !URL.canParse(startUrl)) return true;
  const a = new URL(tabUrl), b = new URL(startUrl);
  return a.origin !== b.origin || a.pathname !== b.pathname;
}

/**
 * CORE2-5 phase 2 [use this tab]: the tab a held run re-pins to: the allowed tab the user used last (the one in front),
 * with its host for the pin's origin. `origin` (D-rev21): the run's site; only a tab on it. undefined: none is open.
 */
export function useThisTab(
  tabs: readonly TabSeen[], allowed: (url?: string) => boolean, origin?: string,
): { tab: number; origin: string } | undefined {
  // D-rev21: only a tab on the run's own site (runs.tab_origin): a GST tab never takes a chat app's run.
  const t = tabs.filter((x) => allowed(x.url) && x.url && URL.canParse(x.url) && (!origin || sameSite(new URL(x.url).hostname, origin.split(":")[0]!)))
    .sort((a, b) => b.lastAccessed - a.lastAccessed)[0];
  return t ? { tab: t.id, origin: new URL(t.url!).host } : undefined;
}
