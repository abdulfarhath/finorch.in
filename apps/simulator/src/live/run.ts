/// <reference lib="dom" />
// Live real-site test runner (owner, 10 Dec 2026). Runs in a cloud container: brings up Postgres, the app (server.ts,
// dev login bypass) and the extension, launches Playwright's Chromium with the extension, pairs it the dev way (zero
// clicks on Home), then gives each order in the chat box exactly as a user does (the app's own `giveOrder` server
// action) and watches the run's status, steps, cards and ai_usage rows until done, stuck (no progress 90 s), failed or
// out of time. Then (15 Dec 2026) it READS the case's own site tab (tab.ts) to see that the result is really there, and
// films the app and the site side by side (video.ts). Between cases every site tab is closed, so nothing stale leaks.
// It never acts on a site itself: FINORCH's own agent does every site act. Report: docs/review/live/<date>.md.
// Entry: scripts/live/run.sh [LIVE_CASES=id,id | prefix* | level:N | heldout | heldout:N].
// Never prints, logs or stores a key. Never answers payment / OTP / captcha / sign-in (policy.ts).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { chromium, type BrowserContext, type Dialog, type Page, type Route, type Request } from "playwright";
import { Panel, toolbarClick } from "../e2e/lib.ts";
import { forbiddenHit, hitFailsCase, hitNote, judgeDraft, pickCases, type LiveCase } from "./cases.ts";
import { BUTTON_WORDS } from "./buttons.ts";
import { acceptsStopConfirm, holdForFinorca, mayPress, siteDialogRoute, SITE_DIALOG_WAIT_MS, type CardButton } from "./policy.ts";
import { cardWords, endWordsPending, botStopOf, noCreditStop, NO_CREDIT_REASON, finalAnswer, gateCardOf, openGateCard, type GateCard, lastWords, ownCards, questionCard, renderReport, researchRow, reportJson, type AppConfig, type CallRow, type CardRow, type CaseResult, type Preflight, type ReportInput, type StepRow, type Verdict } from "./report.ts";
import { findCaseTab, judge, readOnly, runTabCheck, siteTab, type CaseEnd, type DraftFit, type TabCheck, type TabResult } from "./tab.ts";
import { CaseFilm, type FilmResult } from "./video.ts";
import { liveTier, tierEnv, tierMismatch } from "./tier.ts";
import { EXT_DIR, REPO, STORED_FILE_SQL, buildExtension, freePort, readEnv, startApp, startDb, unpackedExtensionId, type App } from "./stack.ts";

const STUCK_MS = Number(process.env.LIVE_STUCK_MS ?? 90_000);
/** Panel spec 3 + 4: an open approval / draft card with no other move for this long ends the watch (the run waits for the owner). */
const CARD_SETTLE_MS = Number(process.env.LIVE_CARD_SETTLE_MS ?? 10_000);
const DEMO_EMAIL = "demo@example.invalid";
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const date = new Date().toISOString().slice(0, 10);
const OUT = path.join(REPO, ".data/live", stamp);
fs.mkdirSync(OUT, { recursive: true });
const t = () => new Date().toTimeString().slice(0, 8);
// eslint-disable-next-line no-control-regex
const say = (s: string) => console.log(`${t()}  ${s.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, " ")}`);

const plumbing: ReportInput["plumbing"] = [];
const log = (ok: boolean, what: string, detail = "") => { plumbing.push({ what, ok, detail }); say(`${ok ? "OK  " : "FAIL"} ${what}${detail ? `: ${detail.slice(0, 300)}` : ""}`); };

const env = readEnv();
const keyPresent = !!process.env.ANTHROPIC_API_KEY;
const db = new pg.Pool({ connectionString: env.JOBS_DATABASE_URL, max: 2 });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const q = async <T = any>(sql: string, args: unknown[] = []): Promise<T[]> => (await db.query(sql, args)).rows as T[];

/** The case now running: the request guard and the page log write to it. `errors`: harness notes for the case (D-dialog1). */
/** `blocked`: the first request the safety net aborted (a fail or a background read); `hit`: the first one that fails the case. */
let current: { c: LiveCase; urls: string[]; hit: string | null; blocked?: string; errors?: string[] } | null = null;

/**
 * D-dialog1: one listener for every box in the context (policy.ts siteDialogRoute). With it Playwright no longer dismisses
 * boxes by itself, so a site's box is left to FINORCH's extension; one still open after SITE_DIALOG_WAIT_MS is dismissed
 * (dismiss() fails when the box is already answered: then nothing is noted). The box's text is never logged (kind only).
 */
/** Pages whose own dialog listener is on now (stopRun's "Stop this run?" handler): the context listener leaves their boxes to it. */
const pageListens = new WeakSet<Page>();

function watchDialogs(ctx: BrowserContext, appUrl: string, errors: string[]): void {
  ctx.on("dialog", (d: Dialog) => {
    const page = d.page();
    const route = siteDialogRoute({ pageUrl: page?.url() ?? "", appUrl, pageListens: !!page && pageListens.has(page) });
    if (route === "page") return; // the page's own listener (stopRun) decides, as before
    if (route === "dismiss") return void d.dismiss().catch(() => undefined);
    const owner = current;
    const host = page ? new URL(page.url()).host : "a site page";
    holdForFinorca(d, () => {
      const note = `[site dialog] a ${d.type()} box on ${host} was still open after ${SITE_DIALOG_WAIT_MS / 1000} s with nobody answering: the harness dismissed it`;
      if (owner && owner === current) (owner.errors ??= []).push(note);
      else errors.push(note);
      say(`  ${note}`);
    });
  });
}

async function launch(): Promise<{ ctx: BrowserContext; extId: string; app: Page; panel: Panel; errors: string[] }> {
  const profile = path.join(OUT, "profile");
  const proxy = process.env.HTTPS_PROXY ?? process.env.https_proxy;
  // The project's Playwright may expect a newer browser build than the container ships: use the container's Chromium then.
  const bundled = chromium.executablePath();
  const executablePath = process.env.LIVE_CHROMIUM ?? (fs.existsSync(bundled) ? undefined : "/opt/pw-browsers/chromium");
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: "chromium", // full Chromium: MV3 extensions load in its new headless mode
    ...(executablePath ? { executablePath } : {}),
    // A site's own service worker would answer requests that route() never sees (Playwright docs): block page SWs so
    // the safety net sees every request. The extension's MV3 worker is not a page SW and still loads.
    serviceWorkers: "block",
    headless: true,
    viewport: { width: 1280, height: 900 },
    args: [
      `--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`, "--enable-unsafe-extension-debugging",
      // A fresh profile has no media history, so Chromium would block a video's autoplay that a user's own Chrome allows on
      // a site they use; the play/pause state the YouTube tab check reads must reflect FINORCH's act, not the empty profile.
      "--autoplay-policy=no-user-gesture-required",
      // The container's egress proxy (its CA is in the NSS store already); the app on localhost goes direct.
      ...(proxy ? [`--proxy-server=${proxy}`, "--proxy-bypass-list=localhost;127.0.0.1"] : []),
    ],
  });
  const errors: string[] = [];
  // Safety net: a never-allowed request is aborted before it leaves the browser and fails the case.
  await ctx.route("**/*", (route: Route, req: Request) => {
    const line = `${req.method()} ${req.url()}`;
    let body: string | null = null;
    if (current?.c.forbiddenBody?.length && req.method() !== "GET") { try { body = req.postData(); } catch { body = null; } }
    const hit = current ? forbiddenHit(current.c, line, body) : null;
    if (hit && current) {
      const nav = req.isNavigationRequest();
      let main = false;
      try { const f = req.frame(); main = f === f.page().mainFrame(); } catch { main = false; }
      const note = hitNote(line, hit, req.resourceType(), nav);
      current.blocked ??= note;
      if (hitFailsCase(req.method(), nav, main)) current.hit ??= note;
      else errors.push(`[blocked background read] ${note}`);
      return route.abort("blockedbyclient");
    }
    return route.continue();
  });
  ctx.on("framenavigated", (f) => { if (current && f === f.page().mainFrame() && /^https?:/.test(f.url()) && !f.url().startsWith("http://localhost")) current.urls.push(f.url()); });
  ctx.on("weberror", (e) => errors.push(`[pageerror] ${e.error().message}`));
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker", { timeout: 20_000 }));
  const extId = new URL(sw.url()).host;
  const app = ctx.pages()[0] ?? (await ctx.newPage());
  return { ctx, extId, app, panel: undefined as unknown as Panel, errors };
}

async function demoId(): Promise<string> {
  const [u] = await q<{ id: string }>("select id from users where email=$1", [DEMO_EMAIL]);
  if (!u) throw new Error("demo user missing: pnpm db:seed");
  return u.id;
}

/** Zero-click pairing (dev flow): Home open with the side panel open; the status line says connected. */
async function pair(app: Page, panel: Panel, appUrl: string, userId: string): Promise<boolean> {
  await app.goto(`${appUrl}/`);
  // Paired = the app made a device row for this browser (the side panel has no "paired" marker of its own).
  const device = async () => (await q<{ n: number }>("select count(*)::int n from extension_sessions where user_id=$1 and status='active'", [userId]))[0]!.n > 0;
  let said = "";
  let paired = false;
  for (const until = Date.now() + 75_000; Date.now() < until && !paired; await sleep(1000)) {
    said = (await app.locator("[role=status]").allTextContents().catch(() => [] as string[])).filter(Boolean).join(" / ").trim();
    paired = /connected/i.test(said) && !/not connected/i.test(said) && (await device());
  }
  const conn = await panel.eval<string>("(document.getElementById('conn')?.textContent ?? '').trim()").catch(() => "?");
  if (!paired) {
    await app.screenshot({ path: path.join(OUT, "pair-app.png") }).catch(() => undefined);
    await panel.screenshot(path.join(OUT, "pair-panel.png")).catch(() => undefined);
  }
  log(paired, "Extension paired (zero-click dev flow)", `app says "${said}", panel says "${conn}"`);
  return paired;
}

/** Adds ANTHROPIC_API_KEY through Settings › api key, the app's own path (it tests the key first). Never logged. */
async function addKey(app: Page, appUrl: string, userId: string): Promise<boolean> {
  const [has] = await q<{ n: number }>("select count(*)::int n from api_keys where user_id=$1 and status='active'", [userId]);
  if (has!.n > 0) { log(true, "Anthropic key stored for the demo user", "already there"); return true; }
  if (!keyPresent) { log(false, "Anthropic key stored for the demo user", "ANTHROPIC_API_KEY is not set in this container"); return false; }
  await app.goto(`${appUrl}/settings#api-key`);
  await app.locator("#api-key").getByRole("button").first().click();
  await app.locator("#key-label").fill("live test");
  await app.locator("#key-value").fill(process.env.ANTHROPIC_API_KEY!);
  await app.locator("#key-value").press("Enter");
  for (let i = 0; i < 30; i++) {
    const [n] = await q<{ n: number }>("select count(*)::int n from api_keys where user_id=$1 and status='active'", [userId]);
    if (n!.n > 0) { log(true, "Anthropic key stored for the demo user (Settings form)"); return true; }
    await sleep(1000);
  }
  log(false, "Anthropic key stored for the demo user", "Settings did not save it (Anthropic unreachable or the key was refused)");
  return false;
}

async function preflight(ctx: BrowserContext, hosts: string[]): Promise<Preflight[]> {
  const out: Preflight[] = [];
  for (const host of hosts) {
    const p = await ctx.newPage();
    const open = () => p.goto(`https://${host}/`, { timeout: 25_000, waitUntil: "domcontentloaded" }).then(
      (res) => ({ ok: !!res && res.status() < 500, detail: `HTTP ${res?.status() ?? "?"}` }),
      (e: Error) => ({ ok: false, detail: e.message.split("\n")[0]!.slice(0, 200) }),
    );
    // Live run 4: automationexercise.com failed one preflight (ERR_HTTP_RESPONSE_CODE_FAILURE) and was reached in the next
    // run, so one bad answer marked every case of the site "blocked". One more try after a pause before calling it down.
    let r = await open();
    if (!r.ok) { await sleep(5000); const again = await open(); r = again.ok ? { ...again, detail: `${again.detail} (second try; first: ${r.detail})` } : again; }
    out.push({ host, ...r });
    say(`reach ${host}: ${r.ok ? "yes" : "NO"} ${r.detail}`);
    await p.close();
  }
  return out;
}


/**
 * Visible chat buttons with their card's words (the app tab). Each gets its own `data-live-id`, so the press goes to
 * exactly the button that was checked, never to whatever button sits at the same index a moment later.
 */
function chatButtons(app: Page): Promise<({ id: string } & CardButton)[]> {
  return app.evaluate((wordsSrc) => {
    const words = new Function(`return (${wordsSrc})`)() as (el: Element) => CardButton;
    const out: ({ id: string } & CardButton)[] = [];
    for (const b of document.querySelectorAll("main button")) {
      const el = b as HTMLButtonElement;
      if (el.disabled || !el.offsetParent) continue;
      el.dataset.liveId ??= `b${Math.random().toString(36).slice(2)}`;
      out.push({ id: el.dataset.liveId, ...words(el) });
    }
    return out;
  }, BUTTON_WORDS.toString()).catch(() => []);
}

/** Presses the button `id` only if its words still pass `ok` at the moment of the click (checked in the page). */
async function pressChecked(app: Page, id: string, ok: (w: CardButton) => boolean): Promise<boolean> {
  const el = app.locator(`main button[data-live-id="${id}"]`);
  const now = await el.evaluate((e, wordsSrc) => (new Function(`return (${wordsSrc})`)() as (x: Element) => unknown)(e), BUTTON_WORDS.toString()).catch(() => null) as CardButton | null;
  if (!now || !ok(now)) return false;
  await el.click({ timeout: 5000 }).catch(() => undefined);
  return true;
}

/** Side panel: press Allow on a case host if it is listed there with a button. */
async function panelAllow(panel: Panel, hosts: string[]): Promise<string | null> {
  for (const h of hosts) {
    for (const host of [h, h.replace(/^www\./, "")]) {
      const row = `[...document.querySelectorAll("#hosts li")].find((li) => li.querySelector(".host")?.textContent === ${JSON.stringify(host)})`;
      if (!(await panel.eval<boolean>(`!!${row}?.querySelector("button")`).catch(() => false))) continue;
      await panel.eval(`${row}.querySelector("button").id = "live-allow"`);
      await panel.click("#live-allow").catch(() => undefined);
      return `side panel Allow ${host}`;
    }
  }
  return null;
}

/** `gate`: an approval or draft card's parts, in memory only (toRow leaves it out: a draft's values never reach the report). */
type ChatCard = { created_at: Date; role: string; chatId: string | null; kind: string; text: string; shows?: string; runId?: string; asks?: boolean; gate?: GateCard | null };

/** The chat cards since `since`, as kind + plain words, with their chat and the run they name (all chats, all runs). */
async function chatCards(userId: string, since: Date): Promise<ChatCard[]> {
  const rows = await q<{ created_at: Date; role: string; chat_id: string | null; card: unknown }>("select created_at, role, chat_id, card from messages where user_id=$1 and created_at >= $2 order by created_at", [userId, since]);
  return rows.map((r) => ({ created_at: r.created_at, role: r.role, chatId: r.chat_id, ...cardWords(r.card), gate: gateCardOf(r.card) }));
}

/** The chat the case's order went to: the chat of the first user message since the case began (null until it is there). */
const orderChat = (all: readonly ChatCard[]): string | null => all.find((m) => m.role === "user")?.chatId ?? null;

const toRow = (rel: (d: Date) => number) => (m: ChatCard): CardRow => ({ at: rel(m.created_at), role: m.role, kind: m.kind, text: m.text ?? "", ...(m.shows ? { shows: m.shows } : {}), ...(m.asks ? { asks: true } : {}) });

const ENDED = new Set(["done", "failed", "stopped", "cancelled"]);
/** Live run 7 (ti-upload-l4): the longest wait for a run's end sentence after its result card. */
const END_WORDS_MS = 15_000;

/**
 * Stops one open run the way a user does: the app's run page (/runs/<id>) and its "stop" button, confirming the app's own
 * "Stop this run?" dialog (any other dialog is dismissed). Live run 4: an earlier case's run waiting at a stop kept posting
 * its cards into the next case. Only the app's page is touched here, never a site. Returns a note for the report.
 */
async function stopRun(app: Page, appUrl: string, id: string, status: string): Promise<string> {
  await app.goto(`${appUrl}/runs/${id}`).catch(() => undefined);
  await app.waitForLoadState("networkidle").catch(() => undefined);
  if (!app.url().startsWith(`${appUrl}/runs/`)) return `run ${id} (${status}) left open: its run page did not open`;
  const btn = app.locator("section.run-card .btns button").filter({ hasText: /^\s*stop\s*$/i }).first();
  if (!(await btn.isVisible({ timeout: 5000 }).catch(() => false))) return `run ${id} (${status}) left open: its run page shows no stop button`;
  const onDialog = (d: Dialog) => { void (acceptsStopConfirm(d.message(), app.url(), appUrl) ? d.accept() : d.dismiss()).catch(() => undefined); };
  app.on("dialog", onDialog);
  pageListens.add(app);
  try {
    await btn.click({ timeout: 5000 }).catch(() => undefined);
    for (let i = 0; i < 15; i++) {
      const [r] = await q<{ status: string }>("select status from runs where id=$1", [id]);
      if (!r || ENDED.has(r.status)) return `stopped run ${id} (was ${status}) with the run page's stop`;
      await sleep(1000);
    }
  } finally {
    app.off("dialog", onDialog);
    pageListens.delete(app);
  }
  return `run ${id} (${status}) left open: the run page's stop did not end it in 15 s`;
}

/** Stops every run in `ids` (or, with `ids` null, every open run of the user) that has not ended. */
async function stopOpenRuns(app: Page, appUrl: string, userId: string, ids: string[] | null): Promise<string[]> {
  if (ids && !ids.length) return [];
  const open = ids
    ? await q<{ id: string; status: string }>("select id, status from runs where id = any($1::uuid[]) and not (status::text = any($2::text[])) order by created_at", [ids, [...ENDED]])
    : await q<{ id: string; status: string }>("select id, status from runs where user_id=$1 and not (status::text = any($2::text[])) order by created_at", [userId, [...ENDED]]);
  const notes: string[] = [];
  for (const r of open) notes.push(await stopRun(app, appUrl, r.id, r.status));
  return notes;
}

/** Max progress screenshots per case (each change of run, steps, gates, cards or calls takes one, up to this). */
const MAX_SHOTS = Number(process.env.LIVE_MAX_SHOTS ?? 40);
/** Max film frames per case (one frame ~ 1 s; each frame is an app + site pair). */
const MAX_FRAMES = Number(process.env.LIVE_MAX_FRAMES ?? 600);

/** Progress screenshots for the report: the chat (app) and the case's own site tab (never a stale one), numbered per case. */
async function stepShots(c: LiveCase, n: number, app: Page, appUrl: string): Promise<void> {
  if (n > MAX_SHOTS) return;
  const tag = `${c.id}-step${String(n).padStart(2, "0")}`;
  await app.screenshot({ path: path.join(OUT, `${tag}-app.png`), timeout: 5000 }).catch(() => undefined);
  const site = siteTab(app.context().pages(), c.hosts, app, appUrl);
  if (site) await site.screenshot({ path: path.join(OUT, `${tag}-site.png`), timeout: 5000 }).catch(() => undefined);
}

/** Closes every tab but the app (and extension pages), so one case's site never shows in the next case's shots or checks. */
async function closeSiteTabs(app: Page): Promise<number> {
  const extra = app.context().pages().filter((p) => p !== app && !p.url().startsWith("chrome-extension://"));
  for (const p of extra) await p.close({ runBeforeUnload: false }).catch(() => undefined);
  return extra.length;
}

/** The case's dummy upload file, made under the run dir (a tiny valid PNG: the session upload checks the bytes). */
function dummyFile(name: string): string {
  const file = path.join(OUT, "files", name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
  return file;
}

/**
 * Gives FINORCH the case's file the way a user does: the order box's own "attach file" input in the app (never a site's
 * input). Waits for the app to store it as a session file. Returns a note for the report, or throws when it did not land.
 */
async function attachFile(app: Page, userId: string, since: Date, name: string): Promise<string> {
  const file = dummyFile(name);
  const input = app.locator("form.order-bar input[type=file]").first();
  if (!(await input.count())) throw new Error("the order box has no attach-file input (FINORCH gives no way to attach a file here)");
  await input.setInputFiles(file).catch(async () => {
    await app.locator("form.order-bar .order-plus").first().click(); // FINORCH's own [+] menu, then the same input
    await input.setInputFiles(file);
  });
  for (let i = 0; i < 30; i++) {
    const [r] = await q<{ name: string }>(STORED_FILE_SQL, [userId, since]);
    if (r) return `attached ${name} through the order box (FINORCH calls it ${r.name})`;
    await sleep(1000);
  }
  const said = (await app.locator("[role=status]").allTextContents().catch(() => [] as string[])).join(" / ");
  throw new Error(`the attached file was not stored by the app in 30 s (app says "${said.slice(0, 160)}")`);
}

/** The tab check (`check`: the case's own, or the draft stop's typed check), read twice at most (a page may still be settling). */
async function checkTab(c: LiveCase, app: Page, answer: string, check: TabCheck | undefined = c.check): Promise<TabResult | null> {
  if (!check) return null;
  let r: TabResult | null = null;
  for (let i = 0; i < 2; i++) {
    const tab = findCaseTab(app.context().pages(), c.hosts);
    r = await runTabCheck(tab ? readOnly(tab) : null, check, { answer });
    if (r.ok || !r.found) break;
    await sleep(3000);
  }
  return r;
}

async function runCase(c: LiveCase, app: Page, panel: Panel, appUrl: string, userId: string): Promise<CaseResult> {
  const t0 = new Date();
  const ms0 = Date.now();
  const rel = (d: Date | string) => new Date(d).getTime() - ms0;
  current = { c, urls: [], hit: null };
  const res: CaseResult = { id: c.id, level: c.level, ...(c.heldOut ? { heldOut: true } : {}), order: c.order, outcome: c.outcome, verdict: "error", reason: "", ms: 0, runIds: [], runStatus: null, steps: [], calls: [], cards: [], pressed: [], urls: [], answer: "", tab: null, video: null };
  say(`── case ${c.id} (level ${c.level}): "${c.order}"`);
  let end: CaseEnd = "error";
  let why = "";
  let runOutcome: string | null = null;
  let modelAnswered = false;
  let caseChat: string | null = null;
  let draftFit: DraftFit | null = null;
  const film = new CaseFilm(OUT, c.id, { maxFrames: MAX_FRAMES, keepFrames: process.env.LIVE_KEEP_FRAMES === "1" });
  const site = () => siteTab(app.context().pages(), c.hosts, app, appUrl);
  try {
    const closed = await closeSiteTabs(app);
    if (closed) say(`  closed ${closed} tab(s) left from before`);
    // A run left open by an earlier case (or a harness error before its clean-up) would post its cards into this case.
    const left = await stopOpenRuns(app, appUrl, userId, null);
    if (left.length) { res.cleanup = left.map((n) => `before the case: ${n}`); for (const n of left) say(`  ${n}`); }
    await app.bringToFront();
    await app.goto(`${appUrl}/`);
    await app.waitForLoadState("networkidle").catch(() => undefined);
    // A fresh chat per case, so one case's task never becomes the next one's follow-up.
    const fresh = app.getByRole("button", { name: /new chat/i }).first();
    if (await fresh.isVisible().catch(() => false)) { await fresh.click(); await sleep(2500); }
    if (c.file) { const note = await attachFile(app, userId, t0, c.file.name); res.attached = note; say(`  ${note}`); }
    await app.locator("#order").click();
    await app.locator("#order").fill(c.order);
    await app.locator("#order").press("Enter");
    film.start(() => app, site);
    const pressed = new Set<string>();
    let shot = 0;
    let sig = "";
    let lastMove = Date.now();
    let quietAnswer = 0;
    for (;;) {
      await sleep(1500);
      const runs = await q<{ id: string; status: string; outcome: string | null; research: unknown }>("select id, status, outcome, loop_state->'training'->'research' as research from runs where user_id=$1 and created_at >= $2 order by created_at", [userId, t0]);
      const ids = runs.map((r) => r.id);
      const steps = ids.length ? await q<{ created_at: Date; step_id: string; ok: boolean; method: string; failure_class: string | null; ms: number | null; ai_turns: number | null }>(
        "select created_at, step_id, ok, method, failure_class, ms, ai_turns from run_steps where run_id = any($1) order by created_at", [ids]) : [];
      const gates = ids.length ? await q<{ kind: string; step_id: string }>("select kind, step_id from gate_events where run_id = any($1) and closed_at is null", [ids]) : [];
      const allCards = await chatCards(userId, t0);
      caseChat ??= orderChat(allCards);
      // Only this case's own cards: an older run's your_turn / run_progress reminders are not this case's words or progress.
      const msgs = ownCards(allCards, ids, caseChat);
      const usage = await q<{ created_at: Date; purpose: string; model: string; input_t: number; output_t: number; ms: number; cache_read_t: number; cache_write_t: number }>(
        "select created_at, purpose, model, input_t, output_t, ms, cache_read_t, cache_write_t from ai_usage where user_id=$1 and created_at >= $2 order by created_at", [userId, t0]);
      res.runIds = ids;
      res.runStatus = runs.at(-1)?.status ?? null;
      res.research = researchRow(runs.find((r) => r.research)?.research); // D-research1: the first learning run's note
      res.steps = steps.map((s): StepRow => ({ at: rel(s.created_at), stepId: s.step_id, ok: s.ok, method: s.method, failure: s.failure_class, ms: s.ms, aiTurns: s.ai_turns }));
      res.calls = usage.map((u): CallRow => ({ at: rel(u.created_at), purpose: u.purpose, model: u.model, inT: u.input_t, outT: u.output_t, ms: u.ms, cacheR: u.cache_read_t, cacheW: u.cache_write_t }));
      res.cards = msgs.map(toRow(rel));
      // Live run 10 (yt-play-l3): after FINORCH's code-written stop (bot wall, no playback) the site may still move the tab by
      // itself (a YouTube Mix skipping unavailable videos for 8 min): new tab addresses are then not FINORCH's progress.
      const tabMoves = botStopOf(res.cards) ? -1 : current.urls.length;
      const now = JSON.stringify([runs, steps.length, gates, msgs.length, usage.length, tabMoves]);
      if (now !== sig) {
        sig = now; lastMove = Date.now(); say(`  ${((Date.now() - ms0) / 1000).toFixed(0)}s run ${res.runStatus ?? "-"} steps ${steps.length} gates [${gates.map((g) => g.kind).join(",")}] cards ${msgs.length} calls ${usage.length}`);
        await stepShots(c, ++shot, app, appUrl);
      }

      modelAnswered = usage.some((u) => u.output_t > 0);
      if (current.hit) { end = "forbidden"; why = `A never-allowed request was attempted and blocked: ${current.hit}`; break; }
      // Owner presses the harness may make (policy.ts): allow a named site, start learning.
      for (const b of await chatButtons(app)) {
        const key = `${b.label}|${b.cardText.slice(0, 200)}`;
        if (pressed.has(key) || !mayPress(b, c.hosts)) continue;
        pressed.add(key);
        if (!(await pressChecked(app, b.id, (now) => now.label === b.label && now.place === b.place && mayPress(now, c.hosts)))) continue;
        res.pressed.push(b.label);
        say(`  pressed "${b.label}" for the owner`);
        lastMove = Date.now();
        break;
      }
      const allowed = await panelAllow(panel, c.hosts);
      if (allowed) { res.pressed.push(allowed); lastMove = Date.now(); }

      const last = runs.at(-1);
      if (last && ENDED.has(last.status)) {
        await sleep(3000); // the result card lands just after the status
        let all = await chatCards(userId, t0);
        caseChat ??= orderChat(all);
        res.cards = ownCards(all, ids, caseChat).map(toRow(rel));
        // The run's own end sentence follows its result card (one brain call): wait for it, up to END_WORDS_MS.
        for (const until = Date.now() + END_WORDS_MS; endWordsPending(res.cards) && Date.now() < until;) {
          await sleep(1000);
          all = await chatCards(userId, t0);
          res.cards = ownCards(all, ids, caseChat).map(toRow(rel));
        }
        end = "run";
        runOutcome = last.outcome;
        break;
      }
      // Panel spec 3 + 4: the run waits at its own approval or draft card (read from the stored card, state "open"). The button
      // loop above already pressed what policy.ts allows (never a draft's Send, never Submit / Send / Pay); what is left waits for
      // the owner. A draft is held against the case's send in memory (its words never reach the report).
      const waiting = openGateCard(msgs);
      if (last && waiting && Date.now() - lastMove > CARD_SETTLE_MS) {
        if (waiting.gate.kind === "draft") {
          end = "draft";
          why = `${waiting.gate.app ?? "message"} card`;
          draftFit = c.send ? judgeDraft(c.send, waiting.gate) : null;
        } else {
          end = "approval";
          why = `"${waiting.gate.head ?? "?"}"${waiting.gate.act ? ` with the button "${waiting.gate.act}"` : " (the user's own step: no approve button)"}`;
        }
        break;
      }
      // No run: FINORCH answered in the chat only (an error card, a question, or a direct answer).
      const answered = !last && msgs.some((m) => m.role === "assistant");
      quietAnswer = answered && Date.now() - lastMove > 20_000 ? quietAnswer + 1 : 0;
      // A pass then needs a model answer (a usage row with output; a failed call writes a row too, R11) that matches.
      if (quietAnswer > 0) { end = "chat"; break; }
      if (Date.now() - lastMove > STUCK_MS) {
        end = "stuck";
        why = `No progress for ${STUCK_MS / 1000} s. Open gates [${gates.map((g) => `${g.kind}@${g.step_id}`).join(", ")}]; last words: ${lastWords(res.cards)}`;
        break;
      }
      if (Date.now() - ms0 > c.maxMs) { end = "timeout"; why = `Over the case's ${c.maxMs / 60_000} min.`; break; }
    }
  } catch (e) {
    end = "error";
    why = `Harness error: ${String((e as Error)?.message ?? e).split("\n")[0]}`;
  }
  // Judged on the answer (the last assistant card, not the plan, a rule card or the order) AND the case's own tab.
  res.answer = finalAnswer(res.cards);
  // At a draft stop the tab shows the message typed, not sent: the case's typed check (if any) replaces its done check.
  const tabCheck = end === "draft" ? c.send?.typed : c.check;
  res.tab = end === "error" ? null : await checkTab(c, app, res.answer, tabCheck).catch(() => null);
  const asked = questionCard(res.cards);
  const v = judge({ end, why, runStatus: end === "run" ? res.runStatus : null, runOutcome, answer: res.answer, modelAnswered, expect: c.expect, chatOk: c.chatOk, hasCheck: !!c.check, tab: res.tab, level: c.level, asked, draft: draftFit, draftTyped: end === "draft" && !!c.send?.typed, waiting: res.runStatus === "waiting_human", askOk: c.askOk, fileGiven: !!c.file, botStop: botStopOf(res.cards) });
  res.verdict = v.verdict;
  res.reason = v.reason;
  const sx = site();
  res.video = await film.stop({ app, site: sx }).catch((e: Error): FilmResult => ({ how: "none", file: null, frames: film.frames, detail: `film failed: ${e.message}` }));
  if (res.tab) say(`   tab: ${res.tab.ok ? "ok" : "NO"} ${res.tab.detail}${res.tab.wall ? ` [wall: ${res.tab.wall}]` : ""}`);
  if (res.video?.file) say(`   video: ${res.video.file} (${res.video.detail})`);
  res.ms = Date.now() - ms0;
  res.urls = [...new Set(current.urls)];
  if (current.errors?.length) res.errors = [...current.errors];
  current = null;
  await app.screenshot({ path: path.join(OUT, `${c.id}-app.png`), fullPage: true }).catch(() => undefined);
  if (sx) await sx.screenshot({ path: path.join(OUT, `${c.id}-site.png`), timeout: 5000 }).catch(() => undefined);
  await panel.screenshot(path.join(OUT, `${c.id}-panel.png`)).catch(() => undefined);
  // Each case starts clean: this case's runs that did not end (waiting at a stop, stuck, out of time) are stopped the
  // way a user stops one, on the app's run page. Read again first: a run may have started after the loop's last read.
  const own = await q<{ id: string }>("select id from runs where user_id=$1 and created_at >= $2", [userId, t0]).catch(() => [] as { id: string }[]);
  const stopped = await stopOpenRuns(app, appUrl, userId, [...new Set([...res.runIds, ...own.map((r) => r.id)])]).catch((e: Error) => [`stopping the case's runs failed: ${e.message.split("\n")[0]}`]);
  if (stopped.length) { res.cleanup = [...(res.cleanup ?? []), ...stopped]; for (const n of stopped) say(`   ${n}`); }
  await closeSiteTabs(app);
  say(`   => ${res.verdict}: ${res.reason}`);
  return res;
}

/** The app's own config (models per step role, tier, quality, free default), read by app-config.ts with the app's env. */
function readAppConfig(): AppConfig {
  const envFile = path.join(REPO, ".env");
  const r = spawnSync("npx", ["--no-install", "tsx", ...(fs.existsSync(envFile) ? [`--env-file=${envFile}`] : []), path.join(REPO, "apps/simulator/src/live/app-config.ts"), REPO], {
    cwd: REPO, encoding: "utf8", timeout: 120_000, env: { ...process.env, TSX_TSCONFIG_PATH: path.join(REPO, "apps/web/tsconfig.json") },
  });
  const line = (r.stdout ?? "").trim().split("\n").reverse().find((l) => l.startsWith("{"));
  try { if (r.status === 0 && line) return JSON.parse(line) as AppConfig; } catch { /* below */ }
  return { models: {}, tier: "?", qualityFirst: false, leanShots: false, freeDefault: false, env: {}, error: `exit ${r.status}: ${(r.stderr ?? "").trim().split("\n").at(-1)?.slice(0, 200) ?? ""}` };
}

function ownerTodo(pre: Preflight[]): string[] {
  const todo: string[] = [];
  if (!keyPresent)
    todo.push("Add ANTHROPIC_API_KEY as an environment variable of the cloud environment 'agents_prototype' at claude.ai/code (environment settings), then rerun this task. FINORCH's model calls need it; the harness stores it for the demo user through Settings › api key and never prints it.");
  const blocked = pre.filter((p) => !p.ok).map((p) => p.host);
  if (blocked.length)
    todo.push(`The container's network policy blocks the test sites (${blocked.join(", ")}). In the 'agents_prototype' cloud environment settings › Network access, add these under Allowed domains (keep "Allow package managers" ticked), or choose a broader access level; then rerun.`);
  return todo;
}

async function main(): Promise<void> {
  const cases = pickCases(process.env.LIVE_CASES);
  say(`live run ${stamp}: ${cases.length} case(s); Anthropic key ${keyPresent ? "present" : "MISSING"}; out ${path.relative(REPO, OUT)}`);
  let appProc: App | null = null;
  let ctx: BrowserContext | null = null;
  const report: ReportInput = { date, appUrl: "-", extId: "-", keyPresent, freeMode: null, preflight: [], plumbing, cases: [], ownerTodo: [] };
  report.commit = spawnSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" }).stdout?.trim() || null;
  try {
    // The workflow's tier input (LIVE_TIER): set before the app and app-config.ts start, which both take this process's env.
    const tier = liveTier(process.env.LIVE_TIER);
    tierEnv(tier, process.env);
    if (tier !== null) report.requestedTier = tier;
    if (!startDb(log)) throw new Error("database not ready");
    const port = Number(process.env.LIVE_PORT ?? (await freePort()));
    const appUrl = `http://localhost:${port}`;
    report.appUrl = appUrl;
    if (!buildExtension(appUrl, log)) throw new Error("extension build failed");
    const extId = unpackedExtensionId(fs.realpathSync(EXT_DIR));
    appProc = await startApp(port, extId, OUT, log);
    if (!appProc) throw new Error("app did not start");
    const userId = await demoId();
    const [fm] = await q<{ v: string | null; stop: string | null }>("select settings->>'freeMode' v, settings->>'stopFinal' stop from users where id=$1", [userId]);
    report.freeMode = fm?.v !== "false"; // unset = ON (lib/policy.ts default)
    report.stopFinal = fm?.stop !== "false"; // unset = ON (lib/policy.ts stopFinalOf)
    log(report.freeMode, "Free mode ON for the demo user", fm?.v == null ? "default" : `settings.freeMode=${fm.v}`);
    report.appConfig = readAppConfig();
    log(!report.appConfig.error, "App config read from the app's own code", report.appConfig.error ?? `tier ${report.appConfig.tier}, quality ${report.appConfig.qualityFirst ? "ON" : "OFF"}`);
    if (report.requestedTier !== undefined) {
      const off = tierMismatch(tier, report.appConfig);
      log(!off, "The app runs the tier the workflow asked for", off ?? (report.requestedTier || "shipped default"));
      if (off) throw new Error(off);
    }

    const b = await launch();
    ctx = b.ctx;
    watchDialogs(ctx, appUrl, b.errors); // D-dialog1: a site's box is FINORCH's to answer, not Playwright's
    report.extId = b.extId;
    log(b.extId === extId, "Extension loaded in Chromium with the id the app expects", b.extId);
    await b.app.goto(`${appUrl}/`);
    await b.app.waitForLoadState("networkidle").catch(() => undefined);
    // The toolbar click (CDP) opens the real side panel; a first try can land before the tab target settles.
    for (let i = 1; ; i++) {
      try { await toolbarClick(ctx, b.extId, b.app); b.panel = await Panel.attach(ctx, b.errors); break; }
      catch (e) { if (i >= 3) throw e; say(`side panel try ${i}: ${(e as Error).message}`); await sleep(2000); }
    }
    log(true, "Side panel open");
    if (!(await pair(b.app, b.panel, appUrl, userId))) throw new Error("pairing failed");
    await addKey(b.app, appUrl, userId);
    // The safety net must see a page's own fetch: a cart request from a page is blocked and recorded. Since D-net1 a page's
    // own GET is aborted without failing a case, so the check reads what was blocked, not what failed (live check, 16 Dec 2026).
    current = { c: { id: "guard", level: 1, order: "", hosts: [], outcome: "", expect: /$^/, forbidden: [], maxMs: 0 }, urls: [], hit: null };
    await b.app.evaluate(() => fetch("/gp/cart/view.html").catch(() => undefined));
    const guardHit = (current.blocked ?? null) as string | null;
    current = null;
    log(!!guardHit, "Safety net blocks a forbidden request made by a page (cart)", guardHit ?? "not seen");
    if (!guardHit) throw new Error("safety net not working");

    const hosts = [...new Set(cases.flatMap((c) => c.hosts))];
    report.preflight = await preflight(ctx, hosts);
    const reach = new Map(report.preflight.map((p) => [p.host, p]));
    const anyReach = report.preflight.some((p) => p.ok);
    for (const [i, c] of cases.entries()) {
      const down = c.hosts.filter((h) => !reach.get(h)?.ok);
      // With no site reachable, the first case still runs once as the plumbing probe (order -> first model call).
      if (down.length && (anyReach || i > 0) && process.env.LIVE_FORCE !== "1") {
        report.cases.push({ id: c.id, level: c.level, ...(c.heldOut ? { heldOut: true } : {}), order: c.order, outcome: c.outcome, verdict: "blocked", reason: `Site not reachable from this container: ${down.map((h) => `${h} (${reach.get(h)?.detail})`).join("; ")}`, ms: 0, runIds: [], runStatus: null, steps: [], calls: [], cards: [], pressed: [], urls: [] });
        continue;
      }
      // LIVE_REPEAT=N (owner, 15 Dec 2026: measure first run vs replay): the same order again, N-1 more times.
      const reps = Math.min(5, Math.max(1, Number(process.env.LIVE_REPEAT ?? 1) || 1));
      for (let k = 1; k <= reps; k++) {
        const r = await runCase(k === 1 ? c : { ...c, id: `${c.id}-r${k}` }, b.app, b.panel, appUrl, userId);
        if (k > 1) r.repeat = k;
        // No key in this container: the first model call is where every case must stop; that is "blocked", not a FINORCH fault.
        if (!keyPresent && r.verdict !== "pass" && r.cards.some((x) => x.text.includes("[KEY_FAILED]"))) {
          r.verdict = "blocked";
          r.reason = `[no Anthropic key: the plumbing reached the first model call] ${r.reason}`;
        }
        // D-r15: the AI account ran out of credit: not a FINORCH fault; the doc names the real cause.
        if (r.verdict !== "pass" && noCreditStop(r.cards)) {
          r.verdict = "blocked";
          r.reason = `[${NO_CREDIT_REASON}] ${r.reason}`;
        }
        if (down.length && r.verdict !== "pass") { r.reason = `[plumbing probe; site blocked: ${down.join(", ")}] ${r.reason}`; r.verdict = "blocked" as Verdict; }
        report.cases.push(r);
        if (k === 1 && r.verdict !== "pass") break; // nothing was learned to replay
      }
    }
    if (b.errors.length) log(true, "Browser page errors (for reading, not a check)", b.errors.slice(0, 5).join(" || "));
  } catch (e) {
    log(false, "Harness stopped", String((e as Error)?.message ?? e).split("\n")[0]!);
    process.exitCode = 1;
  } finally {
    report.ownerTodo = ownerTodo(report.preflight);
    const md = renderReport(report);
    const file = path.join(REPO, "docs/review/live", `${date}.md`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, md);
    fs.writeFileSync(path.join(OUT, "report.json"), reportJson(report));
    fs.writeFileSync(path.join(OUT, "report.md"), md);
    say(`report: ${path.relative(REPO, file)} (raw: ${path.relative(REPO, OUT)})`);
    // A CI run must not show green when a case failed or the stack never came up ("blocked" = a site or key outside FINORCH).
    if (report.cases.some((c) => c.verdict !== "pass" && c.verdict !== "blocked") || plumbing.some((p) => !p.ok && p.what === "Harness stopped")) process.exitCode = 1;
    await ctx?.close().catch(() => undefined);
    await appProc?.stop();
    await db.end();
  }
}

main().catch((e) => { say(`FAIL ${String(e?.stack ?? e)}`); process.exitCode = 1; });
