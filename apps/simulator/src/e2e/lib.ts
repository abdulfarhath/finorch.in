/// <reference lib="dom" />
// Real-browser end-to-end helpers: Playwright Chromium with the built extension loaded, a scripted human on the
// simulator, the side panel driven as a tab. Synthetic canary data only; never the demo user.
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { chromium, type BrowserContext, type CDPSession, type Page, type Worker } from "playwright";
import { CANARY_CLIENTS, CANARY_VALUES } from "../../../../packages/shared/src/canary.ts";
import { prefillAll } from "../clients.ts";

export const HERE = import.meta.dirname;
export const REPO = path.resolve(HERE, "../../../..");
export const OUT = process.env.E2E_OUT ?? path.join(REPO, ".data/e2e");
fs.mkdirSync(OUT, { recursive: true });
const env: Record<string, string> = Object.fromEntries(
  fs.readFileSync(path.join(REPO, ".env"), "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
export const APP = process.env.E2E_APP ?? env.APP_URL ?? "http://localhost:3000";
// SIM_PORT in the environment wins over .env, so a test can use its own simulator copy (SIM_PORT=4010 pnpm sim).
export const SIM = `http://localhost:${process.env.SIM_PORT ?? env.SIM_PORT ?? "4000"}`;
export const EXT_DIR = process.env.E2E_EXT_DIR ?? path.join(REPO, "apps/extension/dist");
export const EXT_ORIGIN = process.env.E2E_EXT_ORIGIN ?? env.EXTENSION_ORIGIN ?? "";
export const LOG_FILE = path.join(REPO, "docs/e2e-log.txt");
export { CANARY_CLIENTS, CANARY_VALUES };
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Mark = "PASS" | "FAIL" | "FIX" | "INFO";
/** One plain line per step: console + docs/e2e-log.txt. Never a secret or a client value. */
export function say(mark: Mark, what: string): void {
  // Plain text only: the owner's pane refuses control characters (Playwright errors carry ANSI colour codes).
  // eslint-disable-next-line no-control-regex
  const clean = what.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/[\x00-\x1f\x7f]+/g, " ");
  const line = `${new Date().toTimeString().slice(0, 8)}  ${mark}  ${clean}`;
  console.log(line); // the console keeps the whole detail; the owner's log file gets a short line
  fs.appendFileSync(LOG_FILE, line.slice(0, 122) + "\n");
}
export const results: { mark: Mark; what: string }[] = [];
export function check(ok: boolean, what: string, detail = ""): boolean {
  results.push({ mark: ok ? "PASS" : "FAIL", what: detail ? `${what} (${detail})` : what });
  say(ok ? "PASS" : "FAIL", detail && !ok ? `${what}: ${detail}` : what);
  return ok;
}

// ── DB (read only; the jobs role bypasses RLS) ────────────────────────────
export const db = new pg.Pool({ connectionString: env.JOBS_DATABASE_URL, max: 2 });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const q = async <T = any>(sql: string, args: unknown[] = []): Promise<T[]> => (await db.query(sql, args)).rows as T[];

const SLOW = Number(process.env.E2E_SLOWMO ?? 250);

/**
 * The real side panel. Playwright does not list it as a Page, so it is driven over the browser CDP session:
 * script evaluation for reads, real mouse and key input for clicks and typing (user gestures count).
 */
export class Panel {
  private next = 1;
  private waiting = new Map<number, (r: { result?: unknown; error?: { message: string } }) => void>();
  private constructor(private cdp: CDPSession, private sessionId: string, readonly errors: string[]) {}
  /** What the next `confirm()` in the panel answers. */
  acceptDialogs = true;

  static async attach(ctx: BrowserContext, errors: string[]): Promise<Panel> {
    const cdp = await ctx.browser()!.newBrowserCDPSession();
    let target: { targetId: string } | undefined;
    for (let i = 0; i < 50 && !target; i++) {
      const { targetInfos } = (await cdp.send("Target.getTargets", { filter: [{}] } as never)) as { targetInfos: { targetId: string; type: string; url: string }[] };
      target = targetInfos.find((t) => t.type === "page" && t.url.includes("/sidepanel.html"));
      if (!target) await sleep(200);
    }
    if (!target) throw new Error("the side panel did not open");
    const { sessionId } = (await cdp.send("Target.attachToTarget", { targetId: target.targetId, flatten: false })) as { sessionId: string };
    const panel = new Panel(cdp, sessionId, errors);
    cdp.on("Target.receivedMessageFromTarget" as never, ((m: { sessionId: string; message: string }) => {
      if (m.sessionId === sessionId) panel.onMessage(JSON.parse(m.message) as never);
    }) as never);
    await panel.send("Runtime.enable");
    await panel.send("Page.enable");
    await panel.waitFor("!!document.getElementById('device-h')");
    return panel;
  }

  private onMessage(m: { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message: string } }): void {
    if (m.id !== undefined) return void this.waiting.get(m.id)?.(m);
    if (m.method === "Page.javascriptDialogOpening") void this.send("Page.handleJavaScriptDialog", { accept: this.acceptDialogs });
    if (m.method === "Runtime.exceptionThrown") this.errors.push(`[panel exception] ${JSON.stringify(m.params).slice(0, 300)}`);
    if (m.method === "Runtime.consoleAPICalled" && (m.params?.type === "error" || m.params?.type === "warning"))
      this.errors.push(`[panel ${String(m.params.type)}] ${JSON.stringify(m.params.args).slice(0, 300)}`);
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, (r) => {
        this.waiting.delete(id);
        if (r.error) reject(new Error(`${method}: ${r.error.message}`));
        else resolve(r.result);
      });
      void this.cdp.send("Target.sendMessageToTarget" as never, { sessionId: this.sessionId, message: JSON.stringify({ id, method, params }) } as never).catch(reject);
    });
  }

  /** Evaluates an expression (or `(${fn})()`) in the panel and returns its JSON value. */
  async eval<T>(expr: string | (() => T | Promise<T>)): Promise<T> {
    const expression = typeof expr === "string" ? expr : `(${expr.toString()})()`;
    const r = (await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })) as { result: { value: T }; exceptionDetails?: unknown };
    if (r.exceptionDetails) throw new Error(`panel eval failed: ${JSON.stringify(r.exceptionDetails).slice(0, 300)}`);
    return r.result.value;
  }

  async waitFor(expr: string, ms = 15_000): Promise<boolean> {
    for (const until = Date.now() + ms; Date.now() < until; await sleep(200)) if (await this.eval<boolean>(expr).catch(() => false)) return true;
    return false;
  }

  /** A real mouse click on the first element matching `selector` (scrolled into view first). */
  async click(selector: string): Promise<void> {
    const box = await this.eval<{ x: number; y: number } | null>(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null;
      el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!box) throw new Error(`panel: no element ${selector}`);
    await sleep(SLOW);
    for (const type of ["mousePressed", "mouseReleased"]) await this.send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 });
  }

  async fill(selector: string, text: string): Promise<void> {
    await this.click(selector);
    await this.eval(`document.querySelector(${JSON.stringify(selector)}).select()`);
    await this.send("Input.insertText", { text });
  }

  async screenshot(file: string): Promise<void> {
    const size = await this.eval<{ w: number; h: number }>("({ w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight })");
    const r = (await this.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: size.w, height: size.h, scale: 1 } })) as { data: string };
    fs.writeFileSync(file, Buffer.from(r.data, "base64"));
  }
}

/** Owner role, for the one write a test needs: ending the test user's own web session early (idle sign-out). */
export async function expireWebSessions(email: string): Promise<number> {
  const admin = new pg.Pool({ connectionString: env.DATABASE_URL, max: 1 });
  try {
    const r = await admin.query("update sessions set expires_at = now() - interval '1 minute' where user_id = (select id from users where email = $1 and email <> 'demo@example.invalid')", [email]);
    return r.rowCount ?? 0;
  } finally {
    await admin.end();
  }
}

// ── Browser with the extension ────────────────────────────────────────────
export interface Rig {
  ctx: BrowserContext;
  sw: () => Promise<Worker>;
  extId: string;
  app: Page;
  panel: Panel;
  sim: Page;
  consoleErrors: string[];
  frames: fs.WriteStream;
  drainFrames: () => Promise<Frame[]>;
  allFrames: Frame[];
  close: () => Promise<void>;
}
export interface Frame { t: number; dir: "in" | "out"; raw: Record<string, unknown> }

/** Runs in the service worker: wraps WebSocket so the test can read every frame of the run socket. Test-only. */
function hookSocket(): void {
  const g = globalThis as unknown as { __frames?: unknown[]; __hooked?: boolean; WebSocket: typeof WebSocket };
  if (g.__hooked) return;
  g.__hooked = true;
  g.__frames = [];
  const Real = g.WebSocket;
  g.WebSocket = class extends Real {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      this.addEventListener("message", (ev) => g.__frames!.push({ t: Date.now(), dir: "in", raw: String((ev as MessageEvent).data) }));
      this.addEventListener("close", (ev) => g.__frames!.push({ t: Date.now(), dir: "in", raw: JSON.stringify({ t: "__close", code: (ev as CloseEvent).code }) }));
    }
    override send(data: string | ArrayBufferLike | Blob | ArrayBufferView): void {
      g.__frames!.push({ t: Date.now(), dir: "out", raw: String(data) });
      super.send(data);
    }
  };
}

export async function launch(name: string): Promise<Rig> {
  if (!fs.existsSync(path.join(EXT_DIR, "manifest.json"))) throw new Error(`no built extension at ${EXT_DIR}: run pnpm --filter @orchesh/extension build`);
  const profile = path.join(OUT, `profile-${name}`);
  fs.rmSync(profile, { recursive: true, force: true });
  const headed = process.env.E2E_HEADLESS !== "1" && !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
  if (!headed) say("INFO", "No display reachable (or E2E_HEADLESS=1): Chromium runs headless");
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: "chromium", // the full bundled Chromium: extensions also load in its new headless mode
    headless: !headed,
    slowMo: Number(process.env.E2E_SLOWMO ?? (headed ? 250 : 0)),
    viewport: { width: 1280, height: 900 },
    // --enable-unsafe-extension-debugging: lets CDP `Extensions.triggerAction` stand in for the toolbar click (flow 4).
    args: [
      `--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`, "--enable-unsafe-extension-debugging",
      // E2E_PROXY: a test proxy that sends the run WebSocket to a private engine (restart test). Loopback included.
      ...(process.env.E2E_PROXY ? [`--proxy-server=${process.env.E2E_PROXY}`, "--proxy-bypass-list=<-loopback>"] : []),
    ],
  });
  const consoleErrors: string[] = [];
  const hookWorker = async (w: Worker) => {
    w.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") consoleErrors.push(`[worker ${m.type()}] ${m.text()}`); });
    await w.evaluate(hookSocket).catch(() => undefined);
  };
  ctx.on("serviceworker", (w) => void hookWorker(w));
  ctx.on("weberror", (e) => consoleErrors.push(`[pageerror] ${e.error().message}`));
  ctx.on("console", (m) => { if (m.type() === "error") consoleErrors.push(`[${new URL(m.page()?.url() || "about:blank").pathname} error] ${m.text()}`); });
  const first = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker", { timeout: 15_000 }));
  await hookWorker(first);
  const extId = new URL(first.url()).host;
  const sw = async () => {
    const live = ctx.serviceWorkers().find((w) => w.url().includes(extId));
    if (live) return live;
    const w = await ctx.waitForEvent("serviceworker", { timeout: 15_000 });
    await hookWorker(w);
    return w;
  };
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => undefined);
  const app = ctx.pages()[0] ?? (await ctx.newPage());
  const sim = await ctx.newPage();
  await app.goto(`${APP}/login`);
  // The real side panel: a tab showing sidepanel.html is refused by the worker (sender.tab is set), so the toolbar
  // click is made through CDP on the app tab. That also keeps Chrome's activeTab grant off the portal tab.
  await toolbarClick(ctx, extId, app);
  const panel = await Panel.attach(ctx, consoleErrors);
  const frames = fs.createWriteStream(path.join(OUT, `${name}.frames.jsonl`), { flags: "w" });
  const allFrames: Frame[] = [];
  const drainFrames = async (): Promise<Frame[]> => {
    const w = ctx.serviceWorkers().find((x) => x.url().includes(extId));
    if (!w) return [];
    const got = await w.evaluate(() => {
      const g = globalThis as unknown as { __frames?: { t: number; dir: "in" | "out"; raw: string }[] };
      return g.__frames?.splice(0) ?? [];
    }).catch(() => []);
    const out: Frame[] = [];
    for (const f of got) {
      let raw: Record<string, unknown>;
      try { raw = JSON.parse(f.raw) as Record<string, unknown>; } catch { raw = { unparsed: true }; }
      const fr = { t: f.t, dir: f.dir, raw };
      out.push(fr);
      allFrames.push(fr);
      frames.write(JSON.stringify(fr) + "\n");
    }
    return out;
  };
  return {
    ctx, sw, extId, app, panel, sim, consoleErrors, frames, drainFrames, allFrames,
    close: async () => { await drainFrames(); frames.end(); await ctx.close(); },
  };
}

/** The toolbar icon click (or Alt+Shift+O) on `page`'s tab: opens the side panel and gives Chrome's activeTab grant there. */
export async function toolbarClick(ctx: BrowserContext, extId: string, page: Page): Promise<void> {
  const browser = ctx.browser();
  if (!browser) throw new Error("no browser handle for CDP");
  const cdp = await browser.newBrowserCDPSession();
  const own = await (await ctx.newCDPSession(page)).send("Target.getTargetInfo");
  // The action runs on a tab target; it has the same URL as its page target (the test keeps tab URLs distinct).
  const { targetInfos } = (await cdp.send("Target.getTargets", { filter: [{ type: "tab" }] } as never)) as { targetInfos: { targetId: string; url: string }[] };
  const tabId = targetInfos.find((t) => t.url === own.targetInfo.url)?.targetId;
  if (!tabId) throw new Error("tab target not found");
  await cdp.send("Extensions.triggerAction" as never, { id: extId, targetId: tabId } as never);
  await cdp.detach().catch(() => undefined);
}

export const shot = async (page: Page | Panel, name: string) => {
  const file = path.join(OUT, `${name}.png`);
  if (page instanceof Panel) await page.screenshot(file).catch(() => undefined);
  // caret "initial": the default hides the caret with an inline style, which React reports as a hydration mismatch on a page still loading
  else await page.screenshot({ path: file, fullPage: true, caret: "initial" }).catch(() => undefined);
  return file;
};

// ── App: sign in, pair ─────────────────────────────────────────────────────
export async function signIn(rig: Rig, email: string, password: string): Promise<void> {
  await rig.app.goto(`${APP}/login`);
  await rig.app.getByLabel("Email").fill(email);
  await rig.app.getByLabel("Password", { exact: true }).fill(password);
  await rig.app.getByRole("button", { name: /sign in|log in/i }).click();
  await rig.app.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20_000 });
}

export async function pairDevice(rig: Rig, label: string): Promise<boolean> {
  await rig.app.goto(`${APP}/settings/devices/pair`);
  await rig.app.getByRole("button", { name: /Get pairing code|Get a new code/ }).click();
  const code = (await rig.app.locator("p.font-mono span[aria-hidden]").first().textContent({ timeout: 15_000 }))?.trim() ?? "";
  await rig.panel.fill("#pair-label", label);
  await rig.panel.fill("#pair-code", code);
  await rig.panel.click("#pair-form button[type=submit]");
  return rig.panel.waitFor("!document.getElementById('paired').hidden");
}

const hostRow = (host: string) => `[...document.querySelectorAll("#hosts li")].find((li) => li.querySelector(".host")?.textContent === ${JSON.stringify(host)})`;
/** Allowed sites → Allow for `host` with a real click (chrome.permissions.request needs the gesture). Returns the badge word after it. */
export async function allowHost(rig: Rig, host: string): Promise<string> {
  if (!(await rig.panel.waitFor(`!!${hostRow(host)}`))) return "not listed";
  if (await rig.panel.eval<boolean>(`!!${hostRow(host)}.querySelector("button")`)) {
    await rig.panel.eval(`${hostRow(host)}.querySelector("button").id = "e2e-allow"`);
    await rig.panel.click("#e2e-allow");
    await rig.panel.waitFor(`!${hostRow(host)}?.querySelector("button")`, 8000);
  }
  return rig.panel.eval<string>(`(${hostRow(host)}?.querySelector(".badge")?.textContent ?? "").trim()`);
}

/**
 * Grants an optional host permission the way Chrome's own "Site access" setting does (chrome://extensions → Details),
 * because the prompt that `chrome.permissions.request` raises is browser UI that no page automation can press.
 */
export async function grantSiteAccess(rig: Rig, pattern: string): Promise<void> {
  const page = await rig.ctx.newPage();
  await page.goto(`chrome://extensions/?id=${rig.extId}`);
  await page.evaluate(`chrome.developerPrivate.addHostPermission(${JSON.stringify(rig.extId)}, ${JSON.stringify(pattern)})`);
  await page.close();
}

// ── Side panel state ───────────────────────────────────────────────────────
export interface PanelState {
  run: string; gate: string | null; gateText: string; evidence: string | null; missed: string; sheetVisible: boolean; progress: string;
  ticks: Record<string, string>;
}
export function panelState(rig: Rig): Promise<PanelState> {
  // A string, not a function: the TS runner's helpers do not exist inside the panel.
  return rig.panel.eval<PanelState>(`(() => {
    const txt = (id) => (document.getElementById(id)?.textContent ?? "").trim();
    const vis = (id) => !document.getElementById(id).hidden;
    const ticks = {};
    for (const li of document.querySelectorAll("#sheet-fields li")) ticks[li.querySelector("code")?.textContent ?? ""] = (li.querySelector(":scope > span")?.textContent ?? "").trim();
    return {
      run: txt("run-status"), gate: vis("your-turn") ? txt("turn-kind") : null, gateText: txt("turn-text"),
      evidence: vis("evidence") ? txt("evidence-state") : null, missed: txt("evidence-missed"),
      sheetVisible: vis("sheet"), progress: txt("sheet-progress"), ticks,
    };
  })()`);
}
export async function pressContinue(rig: Rig): Promise<void> {
  await rig.panel.click("#turn-continue");
}

// ── The human at the keyboard on the simulator ─────────────────────────────
const JPEG = path.join(OUT, "synthetic.jpg");
const PDF = path.join(OUT, "synthetic.pdf");
fs.writeFileSync(JPEG, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]), Buffer.alloc(64), Buffer.from([0xff, 0xd9])]));
fs.writeFileSync(PDF, "%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
export const SYNTH = { JPEG, PDF };

export function humanValues(clientIdx: number) {
  const pre = prefillAll(CANARY_CLIENTS[clientIdx]!);
  return (name: string, kind: string, trn?: string): string | undefined => {
    if (name === "username") return "sim_user";
    if (name === "password") return "Sim@12345";
    if (name === "captcha") return "7XK2QF";
    if (/otp$|^evc$/.test(name)) return "123456";
    if (name === "trn") return trn;
    if (pre[name] !== undefined) return pre[name];
    if (/_din$|^pp_phone$|^sac$|middle_name|pp_premises|pp_floor|pp_landmark/.test(name)) return undefined;
    if (name === "hsn") return "1234";
    if (kind === "date") return "2020-01-01";
    return "Synthetic";
  };
}
export type Val = ReturnType<typeof humanValues>;

interface Ctl { i: number; name: string; tag: string; type: string; value: string; checked: boolean; required: boolean; groupChecked: boolean; files: number; firstOption: string; label: string }
const controls = (page: Page): Promise<Ctl[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("form input, form select, form textarea")].map((el, i) => {
      const inp = el as HTMLInputElement;
      return {
        i, name: el.name, tag: el.tagName, type: inp.type ?? "", value: el.value, checked: !!inp.checked,
        required: el.hasAttribute("aria-required") || el.required,
        groupChecked: !!el.name && !!document.querySelector(`input[name="${el.name}"]:checked`),
        files: inp.files?.length ?? 0,
        firstOption: el.tagName === "SELECT" ? ([...(el as HTMLSelectElement).options].find((o) => o.value)?.value ?? "") : "",
        label: (el.id && document.querySelector(`label[for="${el.id}"]`)?.textContent?.trim()) || "",
      };
    }),
  );

/** Fills every empty control of the page's forms, with real typing. `only` limits it to the named controls. Returns how many changed. */
export async function humanFill(page: Page, val: Val, opts: { trn?: string; skip?: (c: Ctl) => boolean } = {}): Promise<number> {
  let n = 0;
  const seenRadio = new Set<string>();
  for (const c of await controls(page)) {
    if (!c.name || c.type === "hidden" || opts.skip?.(c)) continue;
    const el = page.locator("form input, form select, form textarea").nth(c.i);
    if (c.type === "radio") {
      if (seenRadio.has(c.name) || c.groupChecked) { seenRadio.add(c.name); continue; }
      // The option the client's profile names (gender: Others for canary 1), else the first one of the group.
      const want = val(c.name, "radio", opts.trn);
      if (want !== undefined && want !== "Synthetic" && c.value !== want && c.label !== want) continue;
      seenRadio.add(c.name);
      await el.check(); n++; continue;
    }
    if (c.type === "checkbox") {
      if (!c.checked && (c.required || /declaration|citizen|as_primary/.test(c.name) || (c.name === "pp_activity" && !c.groupChecked))) { await el.check(); n++; }
      continue;
    }
    if (c.type === "file") {
      if (c.files === 0 && c.required) { await el.setInputFiles(/photo/.test(c.name) ? JPEG : PDF); n++; }
      continue;
    }
    if (c.value) continue;
    if (c.tag === "SELECT") {
      const v = val(c.name, "select", opts.trn);
      await el.selectOption(v !== undefined && v !== "Synthetic" ? v : c.firstOption).catch(() => el.selectOption(c.firstOption));
      n++; continue;
    }
    const v = val(c.name, c.type, opts.trn);
    if (v === undefined) continue;
    await el.fill(v);
    n++;
  }
  return n;
}

const LINKS: Record<string, string> = {
  "/": "New Registration", "/dashboard": "New Registration", "/registration/partA/trn": "Proceed",
  "/registration/applications": "Edit application",
};
/**
 * Clicks the page's main button or link, as the human would. Returns what it did. `promoters`: the client's promoter
 * rows; on the promoter tab the human presses Add New until the last row is in the form.
 */
export async function clickPrimary(page: Page, dsc: boolean, promoters = 1): Promise<string> {
  const from = new URL(page.url()).pathname;
  const row = Number(/Promoter \/ Partner (\d+)/.exec((await page.locator("legend h2").first().textContent().catch(() => null)) ?? "")?.[1] ?? 0);
  const names = [
    ...(from === "/registration/partB/promoters" && row && row < promoters ? ["Add New"] : []),
    "LOGIN", "Verify", "Proceed", "Save & Continue", dsc ? "Submit with DSC" : "Submit with EVC", "Validate EVC", "Sign",
    "Authenticate with Aadhaar", "Book GSK Appointment", "Continue",
  ];
  for (const name of names) {
    const b = page.getByRole("button", { name, exact: true });
    if (await b.count()) {
      await Promise.all([page.waitForLoadState("load"), b.first().click()]);
      await page.waitForLoadState("load");
      return `button ${name}: ${from} -> ${new URL(page.url()).pathname}`;
    }
  }
  const l = LINKS[from];
  if (l) {
    const a = page.getByRole("link", { name: l }).first();
    if (await a.count()) {
      await a.click();
      await page.waitForLoadState("load");
      return `link ${l}: ${from} -> ${new URL(page.url()).pathname}`;
    }
  }
  return `nothing to click on ${from}`;
}

/** Canary values found in a text (the demo email is not a client value). */
export function canaryHits(text: string): string[] {
  return CANARY_VALUES.filter((v) => v !== "demo@example.invalid" && text.includes(v));
}
