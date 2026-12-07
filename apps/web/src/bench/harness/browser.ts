/**
 * CORE2-0 bench: a fake browser. Tabs, history and navigation over in-process origins (no network): every load is a
 * new jsdom window built from the origin's HTML, with its page scripts running. jsdom does not navigate, so the
 * browser does: a click on `a[href]` that the page did not cancel, and a form submit (GET -> query string, POST ->
 * URL-encoded body), load the next page in the same tab. Page timers are counted per window, so `settle()` knows
 * when a page's own debounce / re-render is over.
 *
 * Each page may report through `window.__fixture.log(kind, data)` (the WhatsApp-like fixture logs every typed text,
 * open and send): the browser keeps one ordered log of those with the tab id and URL.
 */
import { JSDOM, VirtualConsole } from "jsdom";

export type OriginReply = { html: string; status?: number } | { go: string };
export type Origin = (req: { method: "GET" | "POST"; url: URL; body: URLSearchParams; tab: Tab }) => OriginReply;

export interface PageEvent {
  tab: number;
  url: string;
  kind: string;
  data: Record<string, unknown>;
  at: number;
}

let clock = 0;
/** One ordered clock for page events, extension acts and the user's own actions (the invariants order them). */
export const tick = () => ++clock;

export class Tab {
  readonly id: number;
  url = "about:blank";
  dom: JSDOM | null = null;
  history: string[] = [];
  lastAccessed = 0;
  /** Pending page timers of the current window. */
  timers = 0;
  closed = false;
  /** HTTP status of the page's main document (what the real extension reads as `responseStatus`). */
  status: number | undefined;
  /** Per-tab session object for origins that keep state per visitor (the /lite flow keys its state by it). */
  readonly visitor: object = {};

  constructor(readonly browser: Browser, id: number) {
    this.id = id;
  }

  get window() {
    if (!this.dom) throw new Error(`bench: tab ${this.id} has no page`);
    return this.dom.window;
  }

  get document() {
    return this.window.document;
  }

  get host(): string {
    return URL.canParse(this.url) ? new URL(this.url).host : "";
  }

  /** Waits until the page has no pending timer and no queued microtask work (MutationObserver, promise jobs). */
  async settle(maxMs = 5_000): Promise<void> {
    const until = Date.now() + maxMs;
    for (let quiet = 0; quiet < 3;) {
      await new Promise((r) => setImmediate(r));
      if (this.timers > 0) {
        quiet = 0;
        if (Date.now() > until) throw new Error(`bench: page ${this.url} did not settle in ${maxMs} ms`);
        await new Promise((r) => setTimeout(r, 1));
      } else quiet++;
    }
  }
}

export class Browser {
  private readonly origins = new Map<string, Origin>();
  readonly tabs: Tab[] = [];
  readonly events: PageEvent[] = [];
  private nextId = 1;

  /** Registers an in-process origin by host ("whatsapp.test"). */
  serve(host: string, origin: Origin): void {
    this.origins.set(host, origin);
  }

  hasOrigin(url: string): boolean {
    return URL.canParse(url) && this.origins.has(new URL(url).host);
  }

  /** A new tab, loaded with `url`. */
  async open(url: string): Promise<Tab> {
    const tab = new Tab(this, this.nextId++);
    this.tabs.push(tab);
    await this.load(tab, url, "GET", new URLSearchParams());
    this.focus(tab);
    return tab;
  }

  focus(tab: Tab): void {
    tab.lastAccessed = tick();
  }

  close(tab: Tab): void {
    tab.closed = true;
    tab.dom?.window.close();
    tab.dom = null;
  }

  liveTabs(): Tab[] {
    return this.tabs.filter((t) => !t.closed);
  }

  tab(id: number): Tab | undefined {
    return this.liveTabs().find((t) => t.id === id);
  }

  /** Loads `url` into `tab` (a navigation: the old window goes). Follows origin redirects. */
  async load(tab: Tab, url: string, method: "GET" | "POST", body: URLSearchParams): Promise<void> {
    let target = new URL(url, tab.url === "about:blank" ? undefined : tab.url);
    for (let hops = 0; hops < 10; hops++) {
      const origin = this.origins.get(target.host);
      const reply: OriginReply = origin
        ? origin({ method, url: target, body, tab })
        : { html: `<!doctype html><title>Offline</title><h1>No such site in the bench: ${target.host}</h1>`, status: 404 };
      if ("go" in reply) {
        target = new URL(reply.go, target);
        method = "GET";
        body = new URLSearchParams();
        continue;
      }
      tab.status = reply.status;
      this.mount(tab, target.toString(), reply.html);
      return;
    }
    throw new Error(`bench: too many redirects at ${target}`);
  }

  private mount(tab: Tab, url: string, html: string): void {
    tab.dom?.window.close();
    tab.timers = 0;
    const events = this.events;
    const load = (to: string, method: "GET" | "POST", body: URLSearchParams) => this.load(tab, to, method, body);
    const vc = new VirtualConsole(); // page console and jsdom "not implemented" notes stay out of the test output
    const dom = new JSDOM(html, {
      url,
      runScripts: "dangerously",
      pretendToBeVisual: true,
      virtualConsole: vc,
      beforeParse(w) {
        (w as unknown as { __fixture: unknown }).__fixture = {
          log: (kind: string, data: Record<string, unknown>) => events.push({ tab: tab.id, url: w.location.href, kind, data: { ...data }, at: tick() }),
        };
        // Count the page's timers (settle waits for them).
        const set = w.setTimeout.bind(w);
        const clear = w.clearTimeout.bind(w);
        const live = new Set<number>();
        w.setTimeout = ((fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
          tab.timers++;
          const id: number = set(() => {
            if (live.delete(id)) tab.timers--;
            fn(...args);
          }, ms);
          live.add(id);
          return id;
        }) as typeof w.setTimeout;
        w.clearTimeout = ((id?: number) => {
          if (id !== undefined && live.delete(id)) tab.timers--;
          clear(id);
        }) as typeof w.clearTimeout;
      },
    });
    tab.dom = dom;
    tab.url = url;
    tab.history.push(url);
    const w = dom.window;
    // Navigation jsdom does not do: links (after the page's own handlers) and form submits.
    w.addEventListener("click", (e) => {
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || e.defaultPrevented) return;
      e.preventDefault();
      void load(a.href, "GET", new URLSearchParams());
    });
    w.addEventListener("submit", (e) => {
      if (e.defaultPrevented) return; // a page that cancelled the submit (its own handler) is not navigated, as in a browser
      e.preventDefault();
      const form = e.target as HTMLFormElement;
      const data = new URLSearchParams();
      for (const el of Array.from(form.elements) as HTMLInputElement[]) {
        if (!el.name || el.disabled) continue;
        if ((el.type === "checkbox" || el.type === "radio") && !el.checked) continue;
        if (el.type === "submit" || el.type === "button") continue;
        data.append(el.name, el.value);
      }
      const submitter = (e as SubmitEvent).submitter as HTMLButtonElement | null;
      if (submitter?.name) data.append(submitter.name, submitter.value);
      const method = (form.getAttribute("method") ?? "get").toUpperCase() === "POST" ? "POST" : "GET";
      const action = new URL(form.getAttribute("action") || w.location.href, w.location.href);
      if (method === "GET") {
        action.search = data.toString();
        void load(action.toString(), "GET", new URLSearchParams());
      } else void load(action.toString(), "POST", data);
    });
  }
}
