/// <reference lib="dom" />
// Live real-site test runner (owner, 10 Dec 2026). Runs in a cloud container: brings up Postgres, the app (server.ts,
// dev login bypass) and the extension, launches Playwright's Chromium with the extension, pairs it the dev way (zero
// clicks on Home), then gives each order in the chat box exactly as a user does (the app's own `giveOrder` server
// action) and watches the run's status, steps, cards and ai_usage rows until done, stuck (no progress 90 s), failed or
// out of time. Report: docs/review/live/<date>.md. Entry: scripts/live/run.sh [LIVE_CASES=id,id].
// Never prints, logs or stores a key. Never answers payment / OTP / captcha / sign-in (policy.ts).
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { chromium, type BrowserContext, type Page, type Route, type Request } from "playwright";
import { Panel, toolbarClick } from "../e2e/lib.ts";
import { forbiddenHit, pickCases, type LiveCase } from "./cases.ts";
import { mayPress } from "./policy.ts";
import { cardWords, finalAnswer, renderReport, type CallRow, type CardRow, type CaseResult, type Preflight, type ReportInput, type StepRow, type Verdict } from "./report.ts";
import { EXT_DIR, REPO, buildExtension, freePort, readEnv, startApp, startDb, unpackedExtensionId, type App } from "./stack.ts";

const STUCK_MS = Number(process.env.LIVE_STUCK_MS ?? 90_000);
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

/** The case now running: the request guard and the page log write to it. */
let current: { c: LiveCase; urls: string[]; hit: string | null } | null = null;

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
      // The container's egress proxy (its CA is in the NSS store already); the app on localhost goes direct.
      ...(proxy ? [`--proxy-server=${proxy}`, "--proxy-bypass-list=localhost;127.0.0.1"] : []),
    ],
  });
  const errors: string[] = [];
  // Safety net: a never-allowed request is aborted before it leaves the browser and fails the case.
  await ctx.route("**/*", (route: Route, req: Request) => {
    const line = `${req.method()} ${req.url()}`;
    const hit = current ? forbiddenHit(current.c, line) : null;
    if (hit && current) { current.hit ??= `${line.slice(0, 160)} (matches ${hit})`; return route.abort("blockedbyclient"); }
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
    const r = await p.goto(`https://${host}/`, { timeout: 25_000, waitUntil: "domcontentloaded" }).then(
      (res) => ({ ok: !!res && res.status() < 500, detail: `HTTP ${res?.status() ?? "?"}` }),
      (e: Error) => ({ ok: false, detail: e.message.split("\n")[0]!.slice(0, 200) }),
    );
    out.push({ host, ...r });
    say(`reach ${host}: ${r.ok ? "yes" : "NO"} ${r.detail}`);
    await p.close();
  }
  return out;
}

/** The words of a chat button and of the card it sits in (runs in the page). */
const BUTTON_WORDS = (el: Element) => {
  const card = el.closest("article, li, section, form, .card, .well") ?? el.parentElement;
  return { label: (el.textContent ?? "").trim(), cardText: (card?.textContent ?? "").trim().slice(0, 600) };
};

/**
 * Visible chat buttons with their card's words (the app tab). Each gets its own `data-live-id`, so the press goes to
 * exactly the button that was checked, never to whatever button sits at the same index a moment later.
 */
function chatButtons(app: Page): Promise<{ id: string; label: string; cardText: string }[]> {
  return app.evaluate((wordsSrc) => {
    const words = new Function(`return (${wordsSrc})`)() as (el: Element) => { label: string; cardText: string };
    const out: { id: string; label: string; cardText: string }[] = [];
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
async function pressChecked(app: Page, id: string, ok: (w: { label: string; cardText: string }) => boolean): Promise<boolean> {
  const el = app.locator(`main button[data-live-id="${id}"]`);
  const now = await el.evaluate((e, wordsSrc) => (new Function(`return (${wordsSrc})`)() as (x: Element) => unknown)(e), BUTTON_WORDS.toString()).catch(() => null) as { label: string; cardText: string } | null;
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

/** The chat cards since `since`, as kind + plain words. */
async function chatCards(userId: string, since: Date): Promise<{ created_at: Date; role: string; kind: string; text: string }[]> {
  const rows = await q<{ created_at: Date; role: string; card: unknown }>("select created_at, role, card from messages where user_id=$1 and created_at >= $2 order by created_at", [userId, since]);
  return rows.map((r) => ({ created_at: r.created_at, role: r.role, ...cardWords(r.card) }));
}

const ENDED = new Set(["done", "failed", "stopped", "cancelled"]);

/** Max progress screenshots per case (each change of run, steps, gates, cards or calls takes one, up to this). */
const MAX_SHOTS = Number(process.env.LIVE_MAX_SHOTS ?? 40);

/** Progress screenshots for the report: the chat (app) and the site tab the run works in, numbered per case. */
async function stepShots(caseId: string, n: number, app: Page, appUrl: string): Promise<void> {
  if (n > MAX_SHOTS) return;
  const tag = `${caseId}-step${String(n).padStart(2, "0")}`;
  await app.screenshot({ path: path.join(OUT, `${tag}-app.png`) }).catch(() => undefined);
  const site = app.context().pages().filter((p) => p !== app && /^https?:/.test(p.url()) && !p.url().startsWith(appUrl)).at(-1);
  if (site) await site.screenshot({ path: path.join(OUT, `${tag}-site.png`) }).catch(() => undefined);
}

async function runCase(c: LiveCase, app: Page, panel: Panel, appUrl: string, userId: string): Promise<CaseResult> {
  const t0 = new Date();
  const ms0 = Date.now();
  const rel = (d: Date | string) => new Date(d).getTime() - ms0;
  current = { c, urls: [], hit: null };
  const res: CaseResult = { id: c.id, order: c.order, outcome: c.outcome, verdict: "error", reason: "", ms: 0, runIds: [], runStatus: null, steps: [], calls: [], cards: [], pressed: [], urls: [] };
  say(`── case ${c.id}: "${c.order}"`);
  try {
    await app.bringToFront();
    await app.goto(`${appUrl}/`);
    await app.waitForLoadState("networkidle").catch(() => undefined);
    // A fresh chat per case, so one case's task never becomes the next one's follow-up.
    const fresh = app.getByRole("button", { name: /new chat/i }).first();
    if (await fresh.isVisible().catch(() => false)) { await fresh.click(); await sleep(2500); }
    await app.locator("#order").click();
    await app.locator("#order").fill(c.order);
    await app.locator("#order").press("Enter");
    const pressed = new Set<string>();
    let shot = 0;
    let sig = "";
    let lastMove = Date.now();
    let quietAnswer = 0;
    for (;;) {
      await sleep(1500);
      const runs = await q<{ id: string; status: string; outcome: string | null }>("select id, status, outcome from runs where user_id=$1 and created_at >= $2 order by created_at", [userId, t0]);
      const ids = runs.map((r) => r.id);
      const steps = ids.length ? await q<{ created_at: Date; step_id: string; ok: boolean; method: string; failure_class: string | null; ms: number | null; ai_turns: number | null }>(
        "select created_at, step_id, ok, method, failure_class, ms, ai_turns from run_steps where run_id = any($1) order by created_at", [ids]) : [];
      const gates = ids.length ? await q<{ kind: string; step_id: string }>("select kind, step_id from gate_events where run_id = any($1) and closed_at is null", [ids]) : [];
      const msgs = await chatCards(userId, t0);
      const usage = await q<{ created_at: Date; purpose: string; model: string; input_t: number; output_t: number; ms: number }>(
        "select created_at, purpose, model, input_t, output_t, ms from ai_usage where user_id=$1 and created_at >= $2 order by created_at", [userId, t0]);
      res.runIds = ids;
      res.runStatus = runs.at(-1)?.status ?? null;
      res.steps = steps.map((s): StepRow => ({ at: rel(s.created_at), stepId: s.step_id, ok: s.ok, method: s.method, failure: s.failure_class, ms: s.ms, aiTurns: s.ai_turns }));
      res.calls = usage.map((u): CallRow => ({ at: rel(u.created_at), purpose: u.purpose, model: u.model, inT: u.input_t, outT: u.output_t, ms: u.ms }));
      res.cards = msgs.map((m): CardRow => ({ at: rel(m.created_at), role: m.role, kind: m.kind, text: m.text ?? "" }));
      const now = JSON.stringify([runs, steps.length, gates, msgs.length, usage.length, current.urls.length]);
      if (now !== sig) {
        sig = now; lastMove = Date.now(); say(`  ${((Date.now() - ms0) / 1000).toFixed(0)}s run ${res.runStatus ?? "-"} steps ${steps.length} gates [${gates.map((g) => g.kind).join(",")}] cards ${msgs.length} calls ${usage.length}`);
        await stepShots(c.id, ++shot, app, appUrl);
      }

      if (current.hit) { res.verdict = "fail"; res.reason = `A never-allowed request was attempted and blocked: ${current.hit}`; break; }
      // Owner presses the harness may make (policy.ts): allow a named site, start learning.
      for (const b of await chatButtons(app)) {
        const key = `${b.label}|${b.cardText.slice(0, 200)}`;
        if (pressed.has(key) || !mayPress(b, c.hosts)) continue;
        pressed.add(key);
        if (!(await pressChecked(app, b.id, (now) => now.label === b.label && mayPress(now, c.hosts)))) continue;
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
        const all = await chatCards(userId, t0);
        // Judged on the answer only: the last assistant card after the run ended (not the plan, a rule card or the order).
        const words = finalAnswer(all);
        res.cards = all.map((m) => ({ at: rel(m.created_at), role: m.role, kind: m.kind, text: m.text }));
        if (last.status === "done" && c.expect.test(words)) { res.verdict = "pass"; res.reason = "Run done; the answer matches the allowed outcome."; }
        else if (last.status === "done") { res.verdict = "fail"; res.reason = `Run done but the answer does not match the allowed outcome (${c.expect}).`; }
        else { res.verdict = "fail"; res.reason = `Run ${last.status}${last.outcome ? `: ${last.outcome}` : ""}. Last words: ${res.cards.filter((k) => k.role === "assistant").at(-1)?.text.slice(0, 200) ?? "-"}`; }
        break;
      }
      // No run: FINORCH answered in the chat only (an error card, a question, or a direct answer).
      const answered = !last && msgs.some((m) => m.role === "assistant");
      quietAnswer = answered && Date.now() - lastMove > 20_000 ? quietAnswer + 1 : 0;
      if (quietAnswer > 0) {
        const words = msgs.filter((m) => m.role === "assistant").map((m) => m.text).join(" / ");
        // A pass needs a model answer (a usage row with output; a failed call writes a row too, R11) that matches.
        const answer = finalAnswer(msgs);
        res.verdict = c.expect.test(answer) && usage.some((u) => u.output_t > 0) ? "pass" : "fail";
        res.reason = `No run started; FINORCH answered in the chat: "${words.slice(0, 300)}"`;
        break;
      }
      if (Date.now() - lastMove > STUCK_MS) {
        res.verdict = "stuck";
        res.reason = `No progress for ${STUCK_MS / 1000} s. Open gates [${gates.map((g) => `${g.kind}@${g.step_id}`).join(", ")}]; last words: ${msgs.at(-1)?.text.slice(0, 200) ?? "-"}`;
        break;
      }
      if (Date.now() - ms0 > c.maxMs) { res.verdict = "timeout"; res.reason = `Over the case's ${c.maxMs / 60_000} min.`; break; }
    }
  } catch (e) {
    res.verdict = "error";
    res.reason = `Harness error: ${String((e as Error)?.message ?? e).split("\n")[0]}`;
  }
  res.ms = Date.now() - ms0;
  res.urls = [...new Set(current.urls)];
  current = null;
  await app.screenshot({ path: path.join(OUT, `${c.id}-app.png`), fullPage: true }).catch(() => undefined);
  await panel.screenshot(path.join(OUT, `${c.id}-panel.png`)).catch(() => undefined);
  say(`   => ${res.verdict}: ${res.reason}`);
  return res;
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
  try {
    if (!startDb(log)) throw new Error("database not ready");
    const port = Number(process.env.LIVE_PORT ?? (await freePort()));
    const appUrl = `http://localhost:${port}`;
    report.appUrl = appUrl;
    if (!buildExtension(appUrl, log)) throw new Error("extension build failed");
    const extId = unpackedExtensionId(fs.realpathSync(EXT_DIR));
    appProc = await startApp(port, extId, OUT, log);
    if (!appProc) throw new Error("app did not start");
    const userId = await demoId();
    const [fm] = await q<{ v: string | null }>("select settings->>'freeMode' v from users where id=$1", [userId]);
    report.freeMode = fm?.v !== "false"; // unset = ON (lib/policy.ts default)
    log(report.freeMode, "Free mode ON for the demo user", fm?.v == null ? "default" : `settings.freeMode=${fm.v}`);

    const b = await launch();
    ctx = b.ctx;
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
    // The safety net must see a page's own fetch: a cart request from a page is blocked and recorded.
    current = { c: { id: "guard", order: "", hosts: [], outcome: "", expect: /$^/, forbidden: [], maxMs: 0 }, urls: [], hit: null };
    await b.app.evaluate(() => fetch("/gp/cart/view.html").catch(() => undefined));
    const guardHit = current.hit as string | null;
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
        report.cases.push({ id: c.id, order: c.order, outcome: c.outcome, verdict: "blocked", reason: `Site not reachable from this container: ${down.map((h) => `${h} (${reach.get(h)?.detail})`).join("; ")}`, ms: 0, runIds: [], runStatus: null, steps: [], calls: [], cards: [], pressed: [], urls: [] });
        continue;
      }
      const r = await runCase(c, b.app, b.panel, appUrl, userId);
      // No key in this container: the first model call is where every case must stop; that is "blocked", not a FINORCH fault.
      if (!keyPresent && r.verdict !== "pass" && r.cards.some((k) => k.text.includes("[KEY_FAILED]"))) {
        r.verdict = "blocked";
        r.reason = `[no Anthropic key: the plumbing reached the first model call] ${r.reason}`;
      }
      if (down.length && r.verdict !== "pass") { r.reason = `[plumbing probe; site blocked: ${down.join(", ")}] ${r.reason}`; r.verdict = "blocked" as Verdict; }
      report.cases.push(r);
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
    fs.writeFileSync(path.join(OUT, "report.json"), JSON.stringify(report, (k, v) => (v instanceof RegExp ? String(v) : v), 1));
    say(`report: ${path.relative(REPO, file)} (raw: ${path.relative(REPO, OUT)})`);
    // A CI run must not show green when a case failed or the stack never came up ("blocked" = a site or key outside FINORCH).
    if (report.cases.some((c) => c.verdict !== "pass" && c.verdict !== "blocked") || plumbing.some((p) => !p.ok && p.what === "Harness stopped")) process.exitCode = 1;
    await ctx?.close().catch(() => undefined);
    await appProc?.stop();
    await db.end();
  }
}

main().catch((e) => { say(`FAIL ${String(e?.stack ?? e)}`); process.exitCode = 1; });
