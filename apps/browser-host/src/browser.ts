// D-srv: tabs of one server Chrome, over CDP. Each page target is attached with a flat session, paused at start so
// the content script is installed before the first document runs. The tab ids are small integers (like chrome.tabs).
import type { CdpEvent, CdpLike } from "./cdp.ts";
import { VIEW } from "./chrome-launch.ts";
import { BINDING, WORLD, pageSource } from "./page-shim.ts";
import { type Resolve, blockedUrl, dnsResolve } from "./ssrf.ts";

export interface Tab {
  id: number;
  targetId: string;
  sessionId: string;
  url: string;
  title: string;
  status: "loading" | "complete";
  mainFrameId?: string;
  lastAccessed: number;
  active: boolean;
}

export interface BrowserBundles {
  extId: string;
  content: string; // built content.js
  hook: string; // built hook.js (page world)
}

type Fn<A extends unknown[]> = (...a: A) => void;
const RECEIVER_GONE = "Could not establish connection. Receiving end does not exist.";
const MESSAGE_MS = 120_000;

export class Browser {
  readonly tabs = new Map<number, Tab>();
  private next = 1;
  private readonly ctxs = new Map<string, number>(); // `${tabId}:${frameId}` -> isolated world context id
  private readonly frameNums = new Map<string, number>(); // `${tabId}:${frameId}` -> small frame number (0 = the top frame, like chrome's frameId)
  private readonly frameIds = new Map<string, string>(); // `${tabId}#${number}` -> frameId
  private nextFrame = 1;
  readonly onUpdated = new Set<Fn<[number, { status?: string; url?: string; title?: string }, Tab]>>();
  readonly onRemoved = new Set<Fn<[number]>>();
  readonly onTabCreated = new Set<Fn<[Tab]>>();
  /** A message from a content script, with the number of the frame it came from (0 = top). The answer goes back to that frame. */
  onContentMessage: (tab: Tab, msg: unknown, frameId: number) => Promise<unknown> = async () => undefined;
  private off: () => void;

  /** `allowPrivate`: tests and dev only. By default every request to a private / loopback / metadata address is refused (ssrf.ts). */
  constructor(
    readonly cdp: CdpLike,
    private readonly b: BrowserBundles,
    private readonly net: { allowPrivate?: boolean; resolve?: Resolve } = {},
  ) {
    this.off = cdp.on((e) => void this.onEvent(e).catch(() => undefined));
  }

  async start(): Promise<void> {
    await this.cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    await this.cdp.send("Target.setDiscoverTargets", { discover: true });
    const { targetInfos } = (await this.cdp.send("Target.getTargets")) as { targetInfos: { targetId: string; type: string; attached: boolean }[] };
    for (const t of targetInfos) if (t.type === "page" && !t.attached) await this.cdp.send("Target.attachToTarget", { targetId: t.targetId, flatten: true }).catch(() => undefined);
  }

  close(): void {
    this.off();
  }

  /** URL of a tab's MAIN frame by CDP frame id (the referrer of a download it starts); undefined for any other frame. */
  // shortcut: only a tab's main frame has a known URL (no per-child-frame tracking) — upgrade: track Page.frameNavigated of child frames
  frameUrl(frameId: string): string | undefined {
    for (const t of this.tabs.values()) if (t.mainFrameId === frameId) return t.url;
    return undefined;
  }

  tabBySession(sessionId: string): Tab | undefined {
    for (const t of this.tabs.values()) if (t.sessionId === sessionId) return t;
    return undefined;
  }

  get(id: number): Tab | undefined {
    return this.tabs.get(id);
  }

  /** The tab the viewer shows: the active one (last activated / created). */
  front(): Tab | undefined {
    return [...this.tabs.values()].filter((t) => t.active).sort((a, b) => b.lastAccessed - a.lastAccessed)[0] ?? [...this.tabs.values()].at(-1);
  }

  activate(id: number): void {
    const t = this.tabs.get(id);
    if (!t) return;
    for (const o of this.tabs.values()) o.active = o === t;
    t.lastAccessed = Date.now();
    void this.cdp.send("Target.activateTarget", { targetId: t.targetId }).catch(() => undefined);
  }

  async navigate(id: number, url: string): Promise<void> {
    const t = this.tabs.get(id);
    if (!t) throw new Error("No tab with id");
    await this.cdp.send("Page.navigate", { url }, t.sessionId);
    t.url = url;
  }

  async create(url: string): Promise<Tab> {
    const { targetId } = (await this.cdp.send("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    const t = await this.waitTab((x) => x.targetId === targetId);
    if (url !== "about:blank") await this.navigate(t.id, url);
    this.activate(t.id);
    return t;
  }

  private waitTab(pred: (t: Tab) => boolean): Promise<Tab> {
    const have = [...this.tabs.values()].find(pred);
    if (have) return Promise.resolve(have);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => (this.onTabCreated.delete(fn), reject(new Error("tab did not attach"))), 10_000);
      const fn = (t: Tab) => {
        if (!pred(t)) return;
        clearTimeout(timer);
        this.onTabCreated.delete(fn);
        resolve(t);
      };
      this.onTabCreated.add(fn);
    });
  }

  /** The small number of a frame of a tab: the main frame is 0, other frames count up (the real extension's frameId). */
  private frameNumber(tab: Tab, frameId: string): number {
    if (frameId === tab.mainFrameId) return 0;
    const key = `${tab.id}:${frameId}`;
    let n = this.frameNums.get(key);
    if (n === undefined) {
      n = this.nextFrame++;
      this.frameNums.set(key, n);
      this.frameIds.set(`${tab.id}#${n}`, frameId);
    }
    return n;
  }

  /** Runtime.evaluate in the isolated world (`iso`, of frame number `frame`) or the page's own (`main`, top frame only). */
  async evaluate(tabId: number, expression: string, world: "iso" | "main" = "iso", frame = 0): Promise<unknown> {
    const t = this.tabs.get(tabId);
    if (!t) throw new Error("No tab with id");
    const frameId = frame === 0 ? t.mainFrameId : this.frameIds.get(`${t.id}#${frame}`);
    const contextId = world === "iso" ? this.ctxs.get(`${t.id}:${frameId}`) : undefined;
    if (world === "iso" && contextId === undefined) throw new Error(RECEIVER_GONE);
    return this.run(t, expression, contextId);
  }

  private async run(t: Tab, expression: string, contextId?: number): Promise<unknown> {
    const r = (await this.cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, ...(contextId !== undefined ? { contextId } : {}) }, t.sessionId)) as {
      result?: { value?: unknown };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    };
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? "evaluate failed");
    return r.result?.value;
  }

  /** chrome.tabs.sendMessage: the top frame (0) or a same-origin child that has the content script (guarded in page-shim.ts). */
  async sendMessage(tabId: number, msg: unknown, frameId = 0): Promise<unknown> {
    const call = this.evaluate(tabId, `__fhDeliver(${JSON.stringify(msg)})`, "iso", frameId).catch((e: unknown) => {
      throw e instanceof Error && /Cannot find context|Execution context|__fhDeliver is not defined|not found/i.test(e.message) ? new Error(RECEIVER_GONE) : e;
    });
    return Promise.race([call, new Promise((_, rej) => setTimeout(() => rej(new Error("message timed out")), MESSAGE_MS).unref())]);
  }

  async screenshot(tabId: number): Promise<string> {
    const t = this.tabs.get(tabId);
    if (!t) throw new Error("No tab with id");
    const r = (await this.cdp.send("Page.captureScreenshot", { format: "png" }, t.sessionId)) as { data: string };
    return `data:image/png;base64,${r.data}`;
  }

  private async setup(sessionId: string, info: { targetId: string; url: string; title?: string }): Promise<void> {
    const s = (m: string, p?: object) => this.cdp.send(m, p, sessionId);
    const tab: Tab = { id: this.next++, targetId: info.targetId, sessionId, url: info.url, title: info.title ?? "", status: "loading", lastAccessed: Date.now(), active: true };
    for (const o of this.tabs.values()) o.active = false;
    this.tabs.set(tab.id, tab);
    await Promise.all([s("Page.enable"), s("Runtime.enable")]);
    const tree = (await s("Page.getFrameTree")) as { frameTree: { frame: { id: string } } };
    tab.mainFrameId = tree.frameTree.frame.id;
    await s("Page.addScriptToEvaluateOnNewDocument", { source: pageSource(this.b.extId, this.b.content), worldName: WORLD });
    await s("Page.addScriptToEvaluateOnNewDocument", { source: this.b.hook });
    await s("Runtime.addBinding", { name: BINDING, executionContextName: WORLD });
    if (!this.net.allowPrivate) await s("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
    await s("Emulation.setDeviceMetricsOverride", { width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false });
    await s("Runtime.runIfWaitingForDebugger").catch(() => undefined);
    for (const f of this.onTabCreated) f(tab);
  }

  private async onEvent(e: CdpEvent): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- CDP event payloads, read field by field and checked by use
    const p = e.params as Record<string, any>;
    if (e.method === "Target.attachedToTarget") {
      if (p.targetInfo?.type === "page") await this.setup(p.sessionId, p.targetInfo);
      else {
        // iframes in their own process, workers, ...: no script is installed (no shim, no content), but their requests are checked too.
        if (!this.net.allowPrivate) await this.cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }, p.sessionId).catch(() => undefined);
        void this.cdp.send("Runtime.runIfWaitingForDebugger", {}, p.sessionId).catch(() => undefined);
      }
      return;
    }
    if (e.method === "Target.detachedFromTarget" || e.method === "Target.targetDestroyed") {
      const t = e.method === "Target.targetDestroyed" ? [...this.tabs.values()].find((x) => x.targetId === p.targetId) : this.tabBySession(p.sessionId);
      if (t && this.tabs.delete(t.id)) for (const f of this.onRemoved) f(t.id);
      return;
    }
    if (e.method === "Target.targetInfoChanged") {
      const t = [...this.tabs.values()].find((x) => x.targetId === p.targetInfo?.targetId);
      if (t && typeof p.targetInfo.title === "string" && p.targetInfo.title !== t.title) t.title = p.targetInfo.title;
      return;
    }
    if (e.method === "Fetch.requestPaused" && e.sessionId) {
      const sid = e.sessionId;
      const blocked = await blockedUrl(String(p.request?.url ?? ""), this.net.resolve ?? dnsResolve).catch(() => true);
      if (blocked) await this.cdp.send("Fetch.failRequest", { requestId: p.requestId, errorReason: "AccessDenied" }, sid).catch(() => undefined);
      else await this.cdp.send("Fetch.continueRequest", { requestId: p.requestId }, sid).catch(() => undefined);
      return;
    }
    const tab = e.sessionId ? this.tabBySession(e.sessionId) : undefined;
    if (!tab) return;
    if (e.method === "Page.frameNavigated" && !p.frame?.parentId) {
      tab.mainFrameId = p.frame.id;
      tab.url = p.frame.url;
      tab.status = "loading";
      for (const f of this.onUpdated) f(tab.id, { status: "loading", url: tab.url }, tab);
    } else if (e.method === "Page.navigatedWithinDocument" && p.frameId === tab.mainFrameId) {
      tab.url = p.url;
      for (const f of this.onUpdated) f(tab.id, { url: tab.url }, tab);
    } else if (e.method === "Page.loadEventFired") {
      tab.status = "complete";
      for (const f of this.onUpdated) f(tab.id, { status: "complete" }, tab);
    } else if (e.method === "Runtime.executionContextCreated" && p.context?.name === WORLD) {
      this.ctxs.set(`${tab.id}:${p.context.auxData?.frameId}`, p.context.id);
    } else if (e.method === "Runtime.executionContextDestroyed") {
      for (const [k, v] of this.ctxs) if (k.startsWith(`${tab.id}:`) && v === p.executionContextId) this.ctxs.delete(k);
    } else if (e.method === "Runtime.executionContextsCleared") {
      for (const k of [...this.ctxs.keys()]) if (k.startsWith(`${tab.id}:`)) this.ctxs.delete(k);
    } else if (e.method === "Runtime.bindingCalled" && p.name === BINDING) {
      let m: { k: number; m: unknown };
      try {
        m = JSON.parse(p.payload);
      } catch {
        return;
      }
      if (!Number.isInteger(m?.k)) return; // __fhReply(k, ...) is built from k: it must be a whole number, nothing else
      // Which frame called: the isolated world context of the call. A context that is not one of ours is ignored.
      let frameId: string | undefined;
      for (const [k, v] of this.ctxs) if (v === p.executionContextId && k.startsWith(`${tab.id}:`)) frameId = k.slice(String(tab.id).length + 1);
      if (frameId === undefined) return;
      const reply = await this.onContentMessage(tab, m.m, this.frameNumber(tab, frameId)).catch(() => undefined);
      await this.run(tab, `__fhReply(${m.k},${JSON.stringify(reply === undefined ? null : JSON.stringify(reply))})`, p.executionContextId).catch(() => undefined);
    }
  }
}
