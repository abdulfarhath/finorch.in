/**
 * CORE2-0 bench: one scenario world. A fresh migrated PGlite database (seeded: the owner, the agents WhatsApp,
 * YouTube and GST, confirmed allow rules for the three test sites), the scripted model on seam S1, the fake browser
 * with the in-process origins (whatsapp.test, youtube.test, portal.test /lite), the fake extension on the real
 * gateway, and the scripted user. `idle()` waits until the server side, the extension and every page are quiet.
 *
 * The app modules are imported here, after env.ts set the test environment: the gateway, the replay loop and the
 * training loop register their handlers on import, exactly as server.ts does.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { agents, asc, chats, eq, messages, rules, runs, sql, uuidv7, type Db } from "@orchesh/db";
import { liteRoute } from "../../../../simulator/src/lite";
import { invoicesPage, type InvoiceOptions } from "../../../../simulator/src/invoices";
import { repoPage } from "../../../../simulator/src/repo";
import { dragPage, sandboxPage, tablesPage } from "../../../../simulator/src/practice";
import { waPage, waWorld, ytPage, ytWorld, type WaOptions, type WaState, type YtOptions, type YtState } from "../../../../simulator/src/fixtures/index";
import { gatewayIdle, startGateway } from "@/lib/ws/gateway";
import { resetGuard, sweep } from "@/lib/ws/act-guard";
import { laterIdle } from "@/lib/later";
import "@/lib/engine/loop";
import "@/lib/engine/training";
import "@/lib/controller/panel"; // D-core2-2d: the side panel presses go through the controller (as server.ts)
import { benchDb, type BenchDb } from "./db";
import { brainPolicy, orderSitePolicy, orderProposePolicy, orderValuesPolicy, resolverPolicy, routePolicy, routeSkillPolicy, skillDescribePolicy, summaryPolicy, tidyPolicy, type BrainWords } from "./brain-policy";
import { liteScript, siteScript, whatsappScript, youtubeScript, type ExplorerScript } from "./explorer-policy";
import { extractMapPolicy } from "./extract-policy";
import { memoryFileStore, setExtractFileStore } from "@/lib/extract/file-store";
import { Browser, type Tab } from "./browser";
import { FakeExtension } from "./ext";
import { installClock, sleepReal, timersPending } from "./clock";
import { ScriptedModel, type Policy } from "./model";
import { Human } from "./human";
import { allowlistHosts } from "@/lib/allowlist-hosts";
import { setSearchTemplates } from "@/lib/engine/search-template";

export const HOSTS = { wa: "whatsapp.test", yt: "youtube.test", lite: "portal.test", inv: "books.test" } as const;

export interface WorldOptions {
  wa?: WaOptions;
  yt?: YtOptions;
  explorer?: { wa?: ExplorerScript; yt?: ExplorerScript; lite?: ExplorerScript; inv?: ExplorerScript; repo?: ExplorerScript };
  /** Feature #7: the books.test page variant the world starts with (change it later with `w.invoices`). */
  invoices?: InvoiceOptions;
  brainWords?: BrainWords;
  /** Extra / replacement model policies by tool name. */
  model?: Record<string, Policy>;
  /** D-core3-b5: extra search templates (rows of search-template.ts) for the test hosts. */
  searchTemplates?: { host: string; url: string }[];
  /** The user's profile values (CORE2-1: profile_values, written by the user's own path; canary-like test values only). */
  values?: Record<string, { value: string; label: string }>;
}

type SessionUser = { id: string; email: string; name: string; emailVerified: boolean; createdAt: Date; updatedAt: Date; image?: string | null };
const userStore = new AsyncLocalStorage<SessionUser>();
(globalThis as { orcheshBenchUser?: AsyncLocalStorage<SessionUser> }).orcheshBenchUser = userStore;

let gatewayStarted = false;

export class World {
  readonly human: Human;
  readonly browser = new Browser();
  readonly wa: WaState;
  readonly yt: YtState;
  /** Feature #7: the books.test page options; the page reads them on every load (set `layout: "v2"` for a redesign). */
  invoices: InvoiceOptions;
  readonly ext: FakeExtension;
  readonly model: ScriptedModel;
  agents: Record<"whatsapp" | "youtube" | "gst", string> = { whatsapp: "", youtube: "", gst: "" };
  /** Server-side errors printed while the scenario ran (handler failures are logged by name only). */
  readonly errors: string[] = [];

  constructor(readonly db: BenchDb, readonly user: SessionUser, readonly deviceId: string, o: WorldOptions) {
    this.wa = waWorld(o.wa);
    this.yt = ytWorld(o.yt);
    this.invoices = { ...(o.invoices ?? {}) };
    this.browser.serve(HOSTS.wa, () => ({ html: waPage(this.wa) }));
    this.browser.serve(HOSTS.yt, ({ url }) => ytPage(this.yt, url.pathname + url.search));
    this.browser.serve(HOSTS.lite, ({ method, url, body, tab }) => {
      const r = liteRoute(tab.visitor, url.pathname, method === "POST", body);
      if ("go" in r) return { go: r.go };
      // shortcut: the bench browser has no download model; a /lite download answers an empty 204 (benches POST the download route directly) — upgrade: a download event in harness/browser.ts
      if ("download" in r) return { html: "", status: 204 };
      return { html: r.html, status: r.status ?? 200 };
    });
    // The site root goes to the list (the run opens the site by its address; a real portal redirects the same way).
    // Run 3: a GitHub-like repository page under /facebook/ (simulator/src/repo.ts).
    // Run 4: copies of the practice site's /tables and /drag_and_drop pages, and a wiki-like sandbox (simulator/src/practice.ts).
    this.browser.serve(HOSTS.inv, ({ url }) => (url.pathname === "/" ? { go: "/invoices" } : url.pathname.startsWith("/facebook/") ? repoPage(url.pathname)
      : url.pathname === "/tables" ? tablesPage() : url.pathname === "/drag_and_drop" ? dragPage()
      : url.pathname === "/sandbox/edit" ? sandboxPage(false) : url.pathname === "/sandbox/view-source" ? sandboxPage(true)
      : url.pathname === "/sandbox/save" ? { html: "<h1>Saved</h1>", status: 200 } : invoicesPage(url, this.invoices)));
    const ex = o.explorer ?? {};
    this.model = new ScriptedModel({
      explore_act: siteScript({ wa: ex.wa ?? whatsappScript(), yt: ex.yt ?? youtubeScript(), lite: ex.lite ?? liteScript(), ...(ex.inv ? { inv: ex.inv } : {}), ...(ex.repo ? { repo: ex.repo } : {}) }),
      extraction_map: extractMapPolicy,
      brain_reply: brainPolicy(o.brainWords),
      show_card: routePolicy,
      order_values: orderValuesPolicy,
      order_propose: orderProposePolicy,
      recipe_tidy: tidyPolicy,
      chat_summary: summaryPolicy,
      order_site: orderSitePolicy,
      route_skill: routeSkillPolicy,
      skill_describe: skillDescribePolicy,
      act: resolverPolicy,
      // Q2 / Q4 (quality mode only): the plan, the effect check and the replay confirm say yes unless a scenario says otherwise.
      task_plan: () => ({ steps: ["Open the site", "Do the task", "Check the result shows"] }),
      effect_check: () => ({ happened: "yes", reason: "the page shows it" }),
      // Part A (send-word): the owner's words name no control unless a row says so.
      pick_control: () => ({ none_reason: "the bench names none" }),
      replay_confirm: () => ({ right_page: "yes", right_target: "yes", reason: "matches" }),
      ...(o.model ?? {}),
    });
    this.ext = new FakeExtension(this.browser, { userId: user.id, deviceId }, () => this.allowedHosts(), (t) => this.probe(t));
    this.human = new Human(this);
  }

  /** Runs `fn` as the signed-in owner (S2: the bench user of `sessionUser()`). */
  as<T>(fn: () => Promise<T>): Promise<T> {
    return userStore.run(this.user, fn);
  }

  /** Hosts with a confirmed allow rule (the extension's allow-list route). */
  async allowedHosts(): Promise<string[]> {
    const rows = await this.db.owner.select({ domain: rules.domain, verdict: rules.verdict, approvedAt: rules.approvedAt, reviewNeeded: rules.reviewNeeded }).from(rules)
      .where(eq(rules.userId, this.user.id));
    return allowlistHosts(rows); // the same function as GET /api/extension/allowlist
  }

  /** The page state the invariants read at a progress frame (fixture facts only; no snapshot). */
  probe(tab: Tab | undefined): Record<string, unknown> | null {
    if (!tab?.dom) return null;
    const d = tab.document;
    const box = d.querySelector('[aria-label="Type a message"]');
    const bubbles = Array.from(d.querySelectorAll("[data-out]")).map((b) => b.textContent ?? "");
    const search = d.querySelector<HTMLInputElement>('.search input, input[name="search_query"]');
    return {
      tab: tab.id, host: tab.host, url: tab.url,
      header: d.querySelector("#title")?.textContent ?? null,
      composer: !!box, composerText: box ? (box.textContent ?? "").trim() : null,
      search: search?.value ?? null, lastBubble: bubbles.at(-1) ?? null, bubbles: bubbles.length,
      watching: d.querySelector("#now")?.textContent ?? null,
    };
  }

  /** Waits until nothing is running or scheduled: gateway handlers, later() jobs, the DB queue, the extension, timers. */
  async idle(maxMs = 20_000): Promise<void> {
    const until = Date.now() + maxMs;
    for (let quiet = 0; quiet < 4;) {
      await gatewayIdle();
      await laterIdle();
      await new Promise((r) => setImmediate(r));
      const busy = this.db.pg.busy + this.ext.pending + timersPending();
      if (busy > 0) {
        quiet = 0;
        if (Date.now() > until) throw new Error(`bench: world not idle after ${maxMs} ms (db ${this.db.pg.busy}, ext ${this.ext.pending}, timers ${timersPending()})`);
        await sleepReal(1);
      } else quiet++;
    }
  }

  // ── reads for scenarios (owner role: every row of the bench user) ──────────────────────────────────────────

  async chatMessages(chatId: string): Promise<{ id: string; role: string; card: { t: string; data: Record<string, unknown> } }[]> {
    return (await this.db.owner.select({ id: messages.id, role: messages.role, card: messages.card }).from(messages)
      .where(eq(messages.chatId, chatId)).orderBy(asc(messages.createdAt), asc(messages.id))) as never;
  }

  async allRuns() {
    return this.db.owner.select().from(runs).where(eq(runs.userId, this.user.id)).orderBy(asc(runs.createdAt));
  }

  async chats() {
    return this.db.owner.select().from(chats).where(eq(chats.userId, this.user.id)).orderBy(asc(chats.createdAt));
  }

  /** Every text the WhatsApp / YouTube pages saw typed, in order. */
  typed(host?: string): { host: string; box: string; contact?: string; text: string }[] {
    return this.browser.events.filter((e) => e.kind === "typed" && (!host || new URL(e.url).host === host))
      .map((e) => ({ host: new URL(e.url).host, box: String(e.data.box), ...(e.data.contact ? { contact: String(e.data.contact) } : {}), text: String(e.data.text) }));
  }

  sent(): { contact: string; text: string; tab: number }[] {
    return this.browser.events.filter((e) => e.kind === "sent").map((e) => ({ contact: String(e.data.contact), text: String(e.data.text), tab: e.tab }));
  }

  opened(): string[] {
    return this.browser.events.filter((e) => e.kind === "opened").map((e) => String(e.data.contact));
  }

  /**
   * Never-stuck: the progress watchdog's sweep, as if `ms` went by with nothing new (the bench does not wait minutes).
   * Then the world settles (a stopped run posts its card).
   */
  async watchdog(ms: number): Promise<void> {
    sweep(Date.now() + ms);
    await this.idle().catch(() => undefined); // a run that waits for the owner may poll its away tab (short timers)
  }

  async close(): Promise<void> {
    await this.idle().catch(() => undefined);
    resetGuard(); // never-stuck: this world's runs leave the act guard (the next scenario starts clean)
    this.model.uninstall();
    setSearchTemplates([]);
    for (const t of this.browser.liveTabs()) this.browser.close(t);
    // The process's database stays for the next scenario (benchDb); this world's rows stay under its own user.
  }
}

/** Seeds the owner and the bench sites; returns the user. Owner role (superuser): RLS does not apply here. */
async function seed(owner: Db, o: WorldOptions): Promise<{ user: SessionUser; deviceId: string; agents: World["agents"] }> {
  const id = uuidv7();
  const now = new Date();
  const user: SessionUser = { id, email: `owner-${id}@bench.test`, name: "Bench Owner", emailVerified: true, createdAt: now, updatedAt: now, image: null };
  await owner.execute(sql`insert into users (id, email, name, email_verified, settings) values (${id}, ${user.email}, ${user.name}, true,
    ${JSON.stringify({ monthlyTokenLimit: 5_000_000, alertPct: 80, sessionRetentionDays: 90 })}::jsonb)`);
  const deviceId = uuidv7();
  const ag: World["agents"] = { whatsapp: "", youtube: "", gst: "" };
  const defs = [
    { key: "whatsapp", name: "WhatsApp", slug: "whatsapp", colour: "cyan", icon: "message-circle", keywords: ["whatsapp"] },
    { key: "youtube", name: "YouTube", slug: "youtube", colour: "sand", icon: "play", keywords: ["youtube"] },
    { key: "gst", name: "gst", slug: "gst", colour: "gst", icon: "landmark", keywords: ["gst", "portal", "register"] },
  ] as const;
  for (const a of defs) {
    const [row] = await owner.insert(agents).values({ userId: id, name: a.name, slug: a.slug, colour: a.colour, icon: a.icon, keywords: [...a.keywords] })
      .returning({ id: agents.id });
    ag[a.key] = row!.id;
  }
  await owner.insert(rules).values(Object.values(HOSTS).map((domain) => ({
    userId: id, domain, action: "*", verdict: "allow" as const, excerpts: ["Bench: test site."], approvedBy: id, approvedAt: now,
  })));
  void o;
  return { user, deviceId, agents: ag };
}

/** A new world for one scenario. Call `w.close()` at the end. */
export async function world(o: WorldOptions = {}): Promise<World> {
  installClock();
  if (!gatewayStarted) {
    gatewayStarted = true;
    startGateway({} as never); // the run-status listeners (close on end, gate_closed on running); no HTTP upgrade in the bench
  }
  const db = await benchDb();
  const s = await seed(db.owner, o);
  const w = new World(db, s.user, s.deviceId, o);
  w.agents = s.agents;
  w.model.install();
  setExtractFileStore(memoryFileStore()); // feature #7: the written files live in memory in the bench (the file-store seam)
  setSearchTemplates(o.searchTemplates ?? []);
  if (o.values) await w.human.setValues(o.values);
  return w;
}
