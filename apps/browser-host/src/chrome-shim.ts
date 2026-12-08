// D-srv: the `chrome.*` the real extension worker (dist/background.js) sees inside the server host. Only what the
// worker calls (listed in the plan): storage in memory, alarms as timers, tabs / scripting / debugger on CDP, the rest stubs.
// The worker's gates (R1 held check in onCdp, R2 values, approve frames) run unchanged: nothing here decides a gate.
import type { Browser, Tab } from "./browser.ts";
import type { ServerDownloads } from "./downloads.ts";

type Listener = (...a: never[]) => unknown;
export function event<A extends unknown[]>() {
  const ls = new Set<(...a: A) => unknown>();
  return {
    ls,
    addListener: (f: (...a: A) => unknown) => void ls.add(f),
    removeListener: (f: (...a: A) => unknown) => void ls.delete(f),
    hasListener: (f: (...a: A) => unknown) => ls.has(f),
    fire: (...a: A) => [...ls].map((f) => f(...a)),
  };
}

/** `https://host/*`, `http://localhost/*` (a match pattern as chrome.tabs.query takes). */
export function matchPattern(pattern: string, url: string): boolean {
  if (pattern === "<all_urls>") return true;
  const m = /^(\*|https?):\/\/([^/]*)\/(.*)$/.exec(pattern);
  if (!m) return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  const [, scheme, host, path] = m as unknown as [string, string, string, string];
  if (scheme !== "*" && `${scheme}:` !== u.protocol) return false;
  if (host !== "*" && !(host.startsWith("*.") ? u.hostname === host.slice(2) || u.hostname.endsWith(host.slice(1)) : u.hostname === host.replace(/:\d+$/, ""))) return false;
  const re = new RegExp(`^${path.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
  return re.test(u.pathname.slice(1) + u.search);
}

function area() {
  const data = new Map<string, unknown>();
  const onChanged = event<[Record<string, { oldValue?: unknown; newValue?: unknown }>, string]>();
  const keysOf = (k: unknown): string[] => (k == null ? [...data.keys()] : typeof k === "string" ? [k] : Array.isArray(k) ? (k as string[]) : Object.keys(k as object));
  return {
    data,
    onChanged,
    async get(k?: unknown) {
      const out: Record<string, unknown> = {};
      for (const key of keysOf(k)) if (data.has(key)) out[key] = structuredClone(data.get(key));
      return out;
    },
    async set(o: Record<string, unknown>) {
      const ch: Record<string, { oldValue?: unknown; newValue?: unknown }> = {};
      for (const [k, v] of Object.entries(o)) {
        ch[k] = { ...(data.has(k) ? { oldValue: data.get(k) } : {}), newValue: v };
        data.set(k, structuredClone(v));
      }
      onChanged.fire(ch, "session");
    },
    async remove(k: string | string[]) {
      const ch: Record<string, { oldValue?: unknown; newValue?: unknown }> = {};
      for (const key of Array.isArray(k) ? k : [k]) if (data.delete(key)) ch[key] = {};
      if (Object.keys(ch).length) onChanged.fire(ch, "session");
    },
    async clear() {
      data.clear();
    },
    async setAccessLevel() {},
  };
}

export interface ShimOptions {
  extId: string;
  version: string;
  /** A content script's message (cdp, user_input, record_events): the worker's own listeners answer it. */
  browser: Browser;
  /** The server browser's chrome.downloads (downloads.ts). Without it the API is an empty stub. */
  downloads?: ServerDownloads;
}

export function makeChrome(o: ShimOptions) {
  const { browser, extId } = o;
  const onMessage = event<[unknown, unknown, (r?: unknown) => void]>();
  const onMessageExternal = event<[unknown, unknown, (r?: unknown) => void]>();
  const onUpdated = event<[number, { status?: string; url?: string; title?: string }, unknown]>();
  const onRemoved = event<[number]>();
  const onAlarm = event<[{ name: string }]>();
  const onDetach = event<[{ tabId?: number }, string]>();
  const winRemoved = event<[number]>();
  const stub = () => event<never[]>();
  const alarms = new Map<string, NodeJS.Timeout>();
  const session = area();
  const local = area();
  const tabView = (t: Tab) => ({ id: t.id, url: t.url, title: t.title, status: t.status, windowId: 1, active: t.active, index: t.id, lastAccessed: t.lastAccessed, discarded: false });

  browser.onUpdated.add((id, info, t) => void onUpdated.fire(id, info, tabView(t)));
  browser.onRemoved.add((id) => void onRemoved.fire(id));

  /** Run one message through the worker's listeners like the browser does; resolves with the first answer. */
  const dispatch = (ev: ReturnType<typeof event<[unknown, unknown, (r?: unknown) => void]>>, msg: unknown, sender: unknown): Promise<unknown> =>
    new Promise((resolve) => {
      let waiting = false;
      const respond = (r?: unknown) => resolve(r);
      for (const f of ev.ls) {
        try {
          if (f(msg, sender, respond) === true) waiting = true;
        } catch {
          /* a failing listener must not stop the others */
        }
      }
      if (!waiting) resolve(undefined);
    });

  const chrome = {
    runtime: {
      id: extId,
      getManifest: () => ({ version: o.version }),
      getURL: (p: string) => `chrome-extension://${extId}/${p}`,
      getPlatformInfo: async () => ({ os: "linux", arch: "x86-64" }),
      onMessage,
      onMessageExternal,
      onStartup: stub(),
      onInstalled: stub(),
    },
    storage: { session, local },
    alarms: {
      async get(name: string) {
        return alarms.has(name) ? { name } : undefined;
      },
      async create(name: string, info: { periodInMinutes?: number; delayInMinutes?: number }) {
        clearInterval(alarms.get(name));
        const ms = Math.max(1000, (info.periodInMinutes ?? info.delayInMinutes ?? 1) * 60_000);
        const t = setInterval(() => void onAlarm.fire({ name }), ms);
        t.unref();
        alarms.set(name, t);
      },
      async clear(name: string) {
        const had = alarms.has(name);
        clearInterval(alarms.get(name));
        alarms.delete(name);
        return had;
      },
      onAlarm,
    },
    tabs: {
      async get(id: number) {
        const t = browser.get(id);
        if (!t) throw new Error(`No tab with id: ${id}.`);
        return tabView(t);
      },
      async query(q: { url?: string | string[]; active?: boolean } = {}) {
        const pats = q.url === undefined ? undefined : Array.isArray(q.url) ? q.url : [q.url];
        return [...browser.tabs.values()].filter((t) => (!pats || pats.some((p) => matchPattern(p, t.url))) && (q.active === undefined || t.active === q.active)).map(tabView);
      },
      async update(id: number, p: { url?: string; active?: boolean }) {
        const t = browser.get(id);
        if (!t) throw new Error(`No tab with id: ${id}.`);
        if (p.url) await browser.navigate(id, p.url);
        if (p.active) browser.activate(id);
        return tabView(t);
      },
      async create(p: { url?: string; active?: boolean }) {
        return tabView(await browser.create(p.url ?? "about:blank"));
      },
      sendMessage: (tabId: number, msg: unknown, opt?: { frameId?: number }) => browser.sendMessage(tabId, msg, opt?.frameId ?? 0),
      captureVisibleTab: async (_win?: number, _o?: unknown) => {
        const t = browser.front();
        if (!t) throw new Error("no tab");
        return browser.screenshot(t.id);
      },
      onUpdated,
      onRemoved,
    },
    scripting: {
      // Files are already in the page (Page.addScriptToEvaluateOnNewDocument); a `func` probe runs in the top frame.
      async executeScript(inj: { target: { tabId: number }; func?: (...a: unknown[]) => unknown; args?: unknown[]; files?: string[]; world?: string }) {
        if (!inj.func) return [];
        const expr = `(${inj.func.toString()})(...${JSON.stringify(inj.args ?? [])})`;
        const result = await browser.evaluate(inj.target.tabId, expr, inj.world === "MAIN" ? "main" : "iso").catch(() => browser.evaluate(inj.target.tabId, expr, "main"));
        return [{ frameId: 0, result }];
      },
    },
    debugger: {
      async attach() {},
      async detach() {},
      async sendCommand(target: { tabId: number }, method: string, params?: object) {
        const t = browser.get(target.tabId);
        if (!t) throw new Error("No tab with id");
        return browser.cdp.send(method, params ?? {}, t.sessionId);
      },
      onDetach,
    },
    windows: {
      async create() {
        return { id: 2 };
      },
      async update() {
        return {};
      },
      async remove() {},
      onRemoved: winRemoved,
    },
    sidePanel: { async setPanelBehavior() {}, async open() {} },
    action: { onClicked: stub() },
    downloads: o.downloads
      ? { onCreated: o.downloads.onCreated, onChanged: o.downloads.onChanged, search: (q: { id?: number } = {}) => o.downloads!.search(q) }
      : { onCreated: stub(), onChanged: stub(), async search(_q?: { id?: number }) { return []; } },
    permissions: {
      async contains(_p?: { permissions?: string[]; origins?: string[] }) {
        // site access `all`: the server allow-list is the only limit (D-96). `downloads` too: the server browser is ours (D-dl-host-1).
        return true;
      },
      async request() {
        return false;
      },
      async remove() {
        return true;
      },
      onAdded: stub(),
      onRemoved: stub(),
    },
  };

  return {
    chrome,
    /** The app page's message (externally_connectable): pair, start. */
    external: (msg: unknown, origin: string) => dispatch(onMessageExternal, msg, { origin, id: undefined }),
    /** The side panel's message: take_over, resume, continue, approve, stop. */
    panel: (msg: unknown) => dispatch(onMessage, msg, { id: extId, url: chrome.runtime.getURL("sidepanel.html") }),
    /** A content script's message (trusted: it came from our isolated world). */
    fromTab: (tab: Tab, msg: unknown, frameId = 0) => dispatch(onMessage, msg, { id: extId, tab: tabView(tab), frameId, url: tab.url }),
    session,
    fireAlarm: (name: string) => onAlarm.fire({ name }),
  };
}
export type { Listener };
