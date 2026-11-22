/// <reference lib="dom" />
// Real-browser end-to-end run: `pnpm --filter @orchesh/simulator e2e -- <scenario> [client 1-3]`.
// Scenarios: pair | suggest | suggest-evidence | auto | teach | robust | raise | docs. See README "Real-browser test".
// Needs: the app (`pnpm dev`), the simulator (`pnpm sim`), a built extension whose ID is EXTENSION_ORIGIN, the
// Playwright Chromium (`pnpm --filter @orchesh/simulator exec playwright install chromium`) and a test user
// (E2E_EMAIL / E2E_PASSWORD) that owns canary clients and the REG-01 skill. Never the demo user.
// Test-rig switches: E2E_PROXY (HTTP proxy for this Chromium; used to send the run WebSocket to a private engine),
// E2E_ENGINE (that engine's URL, for Resume), E2E_ENGINE_RESTART (shell command `robust` runs to restart it),
// E2E_DRIFT (simulator drift names for `auto`).
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { activeSteps, zFieldmap, zRecipe } from "../../../../packages/shared/src/index.ts";
import { gateOfControl, scanGates, type Snapshot } from "../../../../packages/snapshot/src/index.ts";
import {
  APP, CANARY_CLIENTS, EXT_ORIGIN, OUT, REPO, SIM, allowHost, canaryHits, check, clickPrimary, db, expireWebSessions, grantSiteAccess, humanFill, humanValues, launch,
  pairDevice, panelState, pressContinue, q, results, say, shot, signIn, sleep, SYNTH, toolbarClick, type Frame, type Rig,
} from "./lib.ts";

const [scenario = "suggest", clientArg = "1"] = process.argv.slice(2).filter((a) => a !== "--");
const clientIdx = Number(clientArg) - 1;
const EMAIL = process.env.E2E_EMAIL ?? "";
const PASSWORD = process.env.E2E_PASSWORD ?? "";
if (!EMAIL || !PASSWORD || EMAIL.startsWith("demo@")) throw new Error("set E2E_EMAIL / E2E_PASSWORD to a test user (not the demo user)");
const CLIENT = process.env.E2E_CLIENT ?? `U2 canary client ${clientIdx + 1}`;
const name = `${scenario}-c${clientIdx + 1}`;
const serverLog = process.env.E2E_SERVER_LOG;
const seedFile = (f: string): unknown => JSON.parse(fs.readFileSync(path.join(REPO, "packages/db/seed/reg01", f), "utf8"));
const RECIPE = zRecipe.parse(seedFile("recipe.json"));
const FIELDMAP = zFieldmap.parse(seedFile("fieldmap.json"));
/** The steps a run for this client goes through (recipe `when` on the client's canary profile). */
const ACTIVE = activeSteps(RECIPE, (bind) => CANARY_CLIENTS[clientIdx]![bind.replace(/^client\./, "") as keyof (typeof CANARY_CLIENTS)[number]]);
const PROMOTERS = Number(CANARY_CLIENTS[clientIdx]!.promoter_count ?? 1);
const DSC = ACTIVE.some((s) => s.id === "submit.dsc");
const logStart = serverLog && fs.existsSync(serverLog) ? fs.statSync(serverLog).size : 0;

async function setup(): Promise<Rig> {
  const rig = await launch(name);
  check(`chrome-extension://${rig.extId}` === EXT_ORIGIN, "Extension loaded in Chromium; its ID matches EXTENSION_ORIGIN");
  await signIn(rig, EMAIL, PASSWORD);
  check(true, "Signed in to the app as the test user");
  check(await pairDevice(rig, `e2e ${name}`), "Paired the extension through the real side panel");
  const first = await allowHost(rig, "localhost");
  if (!/Allowed/.test(first)) {
    // The Allow click raised Chrome's own permission prompt (browser UI). Grant it the Site access way instead.
    say("INFO", "Allow raised Chrome's permission prompt; granting through chrome://extensions Site access");
    await grantSiteAccess(rig, "http://localhost/*");
    await sleep(1000);
  }
  const shown = await rig.panel.eval<string>(`[...document.querySelectorAll("#hosts li")].map((li) => li.textContent).join(" | ")`);
  if (!/Allowed/.test(shown)) await rig.panel.eval("location.reload()").then(() => sleep(1500));
  check(/Allowed/.test(await allowHost(rig, "localhost")), "Allowed sites shows localhost as Allowed");
  const perms = (await (await rig.sw()).evaluate("chrome.permissions.getAll()")) as { origins?: string[] };
  check(!!perms.origins?.includes("http://localhost/*"), "Chrome host permission for http://localhost/* is granted");
  await shot(rig.panel, `${name}-01-panel-paired`);
  return rig;
}

async function dbState(runId: string) {
  const [r] = await q("select status, mode, confirmed_step_id, autonomy_level from runs where id=$1", [runId]);
  const g = await q("select kind, step_id from gate_events where run_id=$1 and closed_at is null", [runId]);
  return { ...r, openGate: g[0] ? `${g[0].kind}@${g[0].step_id}` : null } as { status: string; mode: string; confirmed_step_id: string | null; autonomy_level: string; openGate: string | null };
}

async function startFromChat(rig: Rig): Promise<string> {
  const [before] = await q("select count(*)::int n from runs r join users u on u.id=r.user_id where u.email=$1", [EMAIL]);
  await rig.app.bringToFront();
  await rig.app.goto(`${APP}/`);
  // Wait for THIS message's card: an older card's Start run is on the page already, and a click on it while the
  // message is still being sent is dropped by the chat (`pending`).
  const cards = rig.app.getByRole("button", { name: "Start run" });
  const had = await cards.count();
  await rig.app.locator("#ask").fill(`GST registration for ${CLIENT}`);
  await rig.app.locator("#ask").press("Enter");
  await rig.app.waitForFunction((n) => [...document.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Start run").length > n && !/Working/.test(document.querySelector("form p[role=status]")?.textContent ?? ""), had, { timeout: 20_000 });
  const start = cards.last();
  await start.click();
  const status = rig.app.locator("form p[role=status]");
  await rig.app.waitForFunction(() => /Run started/.test(document.querySelector("form p[role=status]")?.textContent ?? ""), null, { timeout: 20_000 }).catch(() => undefined);
  const word = ((await status.textContent()) ?? "").trim();
  check(/extension picked it up/.test(word), "Started a REG-01 run from the app chat; the extension picked it up", word);
  const [run] = await q("select r.id from runs r join users u on u.id=r.user_id where u.email=$1 order by r.created_at desc limit 1", [EMAIL]);
  const [after] = await q("select count(*)::int n from runs r join users u on u.id=r.user_id where u.email=$1", [EMAIL]);
  if (after.n !== before.n + 1) { await shot(rig.app, `${name}-02-chat-no-run`); throw new Error("no new run row"); }
  await shot(rig.app, `${name}-02-chat-started`);
  return run.id as string;
}

interface Outcome { /** `status@path` of every pause or review stop the human resumed. */ stops: string[]; runId: string; gates: { kind: string; path: string; db: string | null }[]; ticked: Set<string>; helped: string[]; final: Awaited<ReturnType<typeof dbState>>; dos: DoRec[] }
interface DoRec { op: string; step?: string; role?: string; label?: string; secret?: boolean; hasValue: boolean; gateControl: boolean; result?: string }

/** Reads the run socket's frames: every non-WAIT `do`, its target on the snapshot it was built on, and its result. */
function readDos(frames: Frame[], into: DoRec[], st: { snap?: Snapshot; pending?: DoRec }): void {
  for (const f of frames) {
    const r = f.raw as { t?: string; act?: { op: string; target_id?: number }; step_id?: string; value?: unknown; snapshot?: Snapshot; ok?: boolean; failure?: string };
    if (f.dir === "out" && r.t === "snapshot" && r.snapshot) st.snap = r.snapshot;
    if (f.dir === "out" && r.t === "result" && st.pending) { st.pending.result = r.ok ? "ok" : (r.failure ?? "failed"); st.pending = undefined; }
    if (f.dir !== "in" || r.t !== "do" || !r.act || r.act.op === "WAIT") continue;
    const el = r.act.target_id === undefined ? undefined : st.snap?.els[r.act.target_id];
    const rec: DoRec = {
      op: r.act.op, step: r.step_id, role: el?.role, label: el?.label, secret: el?.secret, hasValue: typeof r.value === "string",
      gateControl: !!el && (!!el.secret || gateOfControl(el.role, el.label ?? "", el.secret) !== undefined || (st.snap ? scanGates(st.snap).gates.some((g) => (g as { ids?: number[] }).ids?.includes(el.id)) : false)),
    };
    into.push(rec);
    st.pending = rec;
  }
}

/** The TRN the portal issued in this browser session (the human reads it off the page and types it at the TRN login). */
let trn: string | undefined;

/** Walks the whole simulator flow as the human. In autofill the human only does gates, pauses and hand-overs. */
async function drive(
  rig: Rig, runId: string,
  opts: { auto: boolean; copy?: boolean; maxS?: number; onTick?: (path: string, n: number) => Promise<void>; until?: (page: string, s: Awaited<ReturnType<typeof dbState>>, gate: string | null) => boolean; skip?: (name: string) => boolean },
): Promise<Outcome> {
  const val = humanValues(clientIdx);
  const dsc = DSC;
  const out: Outcome = { stops: [], runId, gates: [], ticked: new Set(), helped: [], final: await dbState(runId), dos: [] };
  const fst: { snap?: Snapshot; pending?: DoRec } = {};
  let ackAt = 0;
  let copied = !opts.copy;
  let lastProgress = "";
  let idleAt = Date.now();
  let n = 0;
  await rig.sim.bringToFront();
  const t0 = Date.now();
  while (Date.now() - t0 < (opts.maxS ?? 1500) * 1000) { // a full Prepare + check walk of the second seed version takes about 15 minutes
    await sleep(3500); // one watch poll of the server
    readDos(await rig.drainFrames(), out.dos, fst);
    const ps = await panelState(rig);
    const s = await dbState(runId);
    const page = new URL(rig.sim.url()).pathname;
    for (const [bind, word] of Object.entries(ps.ticks)) {
      if (!/Filled/.test(word)) continue;
      // Tick timeline (which page first showed each row as Filled): bind names and paths only.
      if (!out.ticked.has(bind)) fs.appendFileSync(path.join(OUT, `${name}.ticks.jsonl`), JSON.stringify({ page, bind }) + "\n");
      out.ticked.add(bind);
    }
    if (page === "/registration/partA/trn") trn = ((await rig.sim.locator("strong").first().textContent().catch(() => null)) ?? trn)?.trim();
    // Autofill clicks through the "TRN issued" page before the human can read it; the portal also sends the TRN by
    // SMS / e-mail. The rig reads it from the same page with the session's cookies (a GET, nothing changes).
    if (!trn && page === "/registration/trn") trn = /<strong>([^<]+)<\/strong>/.exec(await rig.ctx.request.get(`${SIM}/registration/partA/trn`).then((r) => r.text(), () => ""))?.[1]?.trim();
    const progress = `${s.status}|${s.confirmed_step_id}|${s.openGate}|${ps.gate}|${page}|${out.dos.length}`;
    if (progress !== lastProgress) { lastProgress = progress; idleAt = Date.now(); }
    await opts.onTick?.(page, n++);
    if (["done", "failed", "stopped"].includes(s.status) || opts.until?.(page, s, ps.gate)) break;
    if (page === "/registration/ack" && !ps.gate) {
      ackAt ||= Date.now();
      if (Date.now() - ackAt > 40_000) break;
      continue;
    }
    // At the review stop (ready_to_submit) the human reviews and resumes first, even when the panel already shows the gate.
    if (ps.gate && s.status !== "ready_to_submit") {
      const filled = await humanFill(rig.sim, val, { trn });
      const did = await clickPrimary(rig.sim, dsc, PROMOTERS);
      out.gates.push({ kind: ps.gate.replace(/^!\s*/, "").replace(/: needs you$/, ""), path: page, db: s.openGate });
      say("INFO", `Your turn "${out.gates.at(-1)!.kind}" on ${page}: human typed ${filled} fields, ${did.split(":")[0]}; Continue`);
      await pressContinue(rig);
      continue;
    }
    if (s.status === "paused" || s.status === "ready_to_submit") {
      const filled = await humanFill(rig.sim, val, { trn });
      await rig.app.goto(`${APP}/runs/${runId}`);
      await shot(rig.app, `${name}-run-${s.status}-${page.replace(/\W+/g, "_")}`);
      if (process.env.E2E_ENGINE) {
        // Private engine (test rig): its run loop does not hear the live app's Resume, so it gets the same call itself.
        const [u] = await q("select id from users where email=$1", [EMAIL]);
        await fetch(`${process.env.E2E_ENGINE}/resume/${runId}?user=${u.id}`, { method: "POST" });
      } else if (s.status === "ready_to_submit") {
        // fill_all_review: the review stop is answered on the review page (field list, then Approve), not with Resume.
        await rig.app.goto(`${APP}/runs/${runId}/review`);
        await shot(rig.app, `${name}-review`);
        const approve = rig.app.getByRole("button", { name: "Approve and hand over for submit" });
        check(await approve.isEnabled(), "Review page lists the fields code filled; Approve is enabled (no failing check)");
        await approve.click();
        await sleep(2000);
      } else {
        await rig.app.getByRole("button", { name: "Resume" }).click();
        await rig.app.waitForFunction(() => /Run resumed|Error/.test(document.body.textContent ?? ""), null, { timeout: 15_000 }).catch(() => undefined);
      }
      out.stops.push(`${s.status}@${page}`);
      say("INFO", `Run ${s.status} on ${page}: human checked the page (typed ${filled} left-over fields) and pressed Resume in the app`);
      await rig.sim.bringToFront();
      continue;
    }
    if (opts.auto) {
      if (Date.now() - idleAt < 20_000) continue; // code is filling; the human only watches
      const filled = await humanFill(rig.sim, val, { trn });
      const did = filled > 0 ? `typed ${filled} fields` : await clickPrimary(rig.sim, dsc, PROMOTERS);
      out.helped.push(`${page}: ${did}`);
      say("INFO", `Nothing moved for 20 s on ${page}: human ${did.split(":")[0]}`);
      idleAt = Date.now();
      continue;
    }
    // Suggest / Prepare + check: the human types every field, then moves on.
    if (!copied && ps.sheetVisible && page === "/registration/partA") {
      copied = true;
      await copyPaste(rig, "client.legal_name", "Legal Name of the Business (As mentioned in PAN)");
    }
    const filled = await humanFill(rig.sim, val, { trn, skip: opts.skip ? (c) => opts.skip!(c.name) : undefined });
    if (filled === 0 && !opts.skip) await clickPrimary(rig.sim, dsc, PROMOTERS);
  }
  if (opts.until) return { ...out, final: await dbState(runId) };
  await sleep(3000);
  readDos(await rig.drainFrames(), out.dos, fst);
  out.final = await dbState(runId);
  return out;
}

/** Side panel Copy for one sheet row, then a real paste into the portal field. The value is never printed. */
async function copyPaste(rig: Rig, bind: string, label: string): Promise<void> {
  await rig.panel.eval(`[...document.querySelectorAll("#sheet-fields li")].find((li) => li.querySelector("code")?.textContent === ${JSON.stringify(bind)})?.querySelector("button")?.setAttribute("id", "e2e-copy")`);
  await rig.panel.click("#e2e-copy");
  const live = await rig.panel.waitFor(`/Copied/.test(document.getElementById("sheet-live").textContent)`, 8000);
  const field = rig.sim.getByLabel(label, { exact: true });
  await field.focus();
  await rig.sim.keyboard.press("Control+V");
  const pasted = (await field.inputValue()).length > 0;
  check(live && pasted, `Side panel Copy for ${bind} put the value on the clipboard; pasted into the portal field`, `announced=${live} pasted=${pasted}`);
}

const EXPECT_GATES = (dsc: boolean) => [
  "/login", "/login/otp", "/registration/partA", "/registration/partA/otp", "/registration/trn", "/registration/trn/otp",
  "/registration/submit", dsc ? "/registration/submit/dsc" : "/registration/submit/evc", "/registration/aadhaar", "/registration/gsk",
];

/** Leak scan (R2, R3): no canary value in frames (except `do.value`), run rows, audit rows or the server log. */
async function leakScan(rig: Rig, runId: string): Promise<void> {
  const inValue = rig.allFrames.filter((f) => f.dir === "in" && typeof f.raw.value === "string").length;
  const stripped = rig.allFrames.map((f) => JSON.stringify(f.dir === "in" ? { ...f.raw, value: undefined } : f.raw)).join("\n");
  const rows = JSON.stringify([
    await q("select * from run_steps where run_id=$1", [runId]),
    await q("select * from gate_events where run_id=$1", [runId]),
    await q("select action, target from audit_log where target like $1", [`%${runId}%`]),
    await q("select kind, step_id, s3_key from evidence where run_id=$1", [runId]),
  ]);
  const log = serverLog && fs.existsSync(serverLog) ? fs.readFileSync(serverLog, "utf8").slice(logStart) : "";
  const hits = { frames: canaryHits(stripped).length, rows: canaryHits(rows).length, log: canaryHits(log).length };
  check(hits.frames === 0, `No client value in any frame outside do.value (${rig.allFrames.length} frames, ${inValue} carried a value)`, `${hits.frames} canary hits`);
  check(hits.rows === 0, "No client value in run_steps, gate_events, audit_log or evidence rows of the run", `${hits.rows} canary hits`);
  if (serverLog) check(hits.log === 0, "No client value in the server log written during the run", `${hits.log} canary hits`);
}

async function appPages(rig: Rig, runId: string, word: RegExp): Promise<void> {
  await rig.app.goto(`${APP}/runs/${runId}`);
  const runText = (await rig.app.locator("main").textContent()) ?? "";
  await shot(rig.app, `${name}-90-run-page`);
  check(word.test(runText), `Run page shows the run as ${word.source}`);
  check(canaryHits(runText).length === 0, "Run page shows no client value");
  await rig.app.goto(`${APP}/queue`);
  await shot(rig.app, `${name}-91-queue`);
  const queueText = (await rig.app.locator("main").textContent()) ?? "";
  check(word.test(queueText), `Queue shows a task as ${word.source}`);
  await rig.app.goto(`${APP}/`);
  await shot(rig.app, `${name}-92-chat`);
  await rig.app.goto(`${APP}/runs/${runId}/evidence`);
  await shot(rig.app, `${name}-93-evidence`);
}

async function suggest(withGrant: boolean): Promise<void> {
  const rig = await setup();
  try {
    await rig.sim.goto(`${SIM}/login`);
    if (withGrant) {
      await rig.sim.bringToFront();
      await toolbarClick(rig.ctx, rig.extId, rig.sim);
      say("INFO", "Toolbar icon clicked on the portal tab (CDP Extensions.triggerAction): Chrome's activeTab grant");
    }
    const runId = await startFromChat(rig);
    await sleep(4000);
    const ps0 = await panelState(rig);
    await shot(rig.panel, `${name}-03-panel-run`);
    check(/Connected to the run/.test(ps0.run), "Side panel shows the run as connected", ps0.run);
    // The sheet lists the fields this client's run types: binds of active steps, plus binds no step types.
    const typed = new Set(ACTIVE.map((x) => x.value)), stepped = new Set(RECIPE.steps.map((x) => x.value));
    const rows = Object.keys(FIELDMAP).filter((b) => typed.has(b) || !stepped.has(b)).length;
    check(ps0.sheetVisible && Object.keys(ps0.ticks).length === rows, `Side panel shows the Prepare + check sheet with ${rows} fields`, `${Object.keys(ps0.ticks).length} rows`);
    const copyButtons = await rig.panel.eval<number>(`document.querySelectorAll("#sheet-fields li button").length`);
    check(copyButtons === rows, "Every sheet row has a Copy button", `${copyButtons}`);
    check(/Log in/.test(ps0.gate ?? ""), "Your turn card is up for the portal login", ps0.gate ?? "no card");
    if (withGrant) check(/Screenshots on/.test(ps0.evidence ?? ""), "Side panel says Screenshots on", ps0.evidence ?? "");
    else check(/Screenshots off/.test(ps0.evidence ?? ""), "Side panel says Screenshots off: needs you (no toolbar click yet)", ps0.evidence ?? "");
    const watched = (await (await rig.sw()).evaluate(`chrome.tabs.query({ url: "http://localhost/*" }).then((tabs) => tabs.filter((t) => t.url.startsWith(${JSON.stringify(SIM)})).length)`)) as number;
    check(watched === 1, "The extension sees the simulator tab as the portal tab");
    let shots = 0;
    const o = await drive(rig, runId, { auto: false, copy: true, onTick: async (page, n) => { if (n % 4 === 0 && shots++ < 40) { await shot(rig.panel, `${name}-10-panel-${String(n).padStart(3, "0")}`); await shot(rig.sim, `${name}-10-sim-${String(n).padStart(3, "0")}-${page.replace(/\W+/g, "_")}`); } } });
    await report(rig, o, { auto: false, withGrant });
  } catch (e) {
    say("FAIL", `Scenario crashed: ${String(e).split("\n")[0]!.slice(0, 90)}`);
    console.error(e);
  } finally {
    await finish(rig);
  }
}

/** The skill's sub-agent page: raise the autonomy level one step when the clean runs are there. */
async function raise(): Promise<void> {
  const rig = await launch(name);
  await signIn(rig, EMAIL, PASSWORD);
  const [sk] = await q("select s.subagent_id, s.autonomy_level, s.clean_run_count from skills s join users u on u.id=s.user_id where u.email=$1 and s.status='approved' order by s.version desc limit 1", [EMAIL]);
  await rig.app.goto(`${APP}/skills/${sk.subagent_id}`);
  await shot(rig.app, `${name}-skill-before`);
  const btn = rig.app.getByRole("button", { name: /^Raise to/ });
  const enabled = (await btn.count()) > 0 && (await btn.isEnabled());
  say("INFO", `Skill is at ${sk.autonomy_level} with ${sk.clean_run_count} clean runs; Raise button ${enabled ? "enabled" : "disabled"}`);
  // packages/db autonomy.ts UNLOCK_RUNS: 3 clean runs unlock fill_pause_page, 10 unlock fill_all_review; the top level has no Raise.
  const LEVELS = ["suggest", "fill_pause_page", "fill_all_review"];
  const need = ({ suggest: 3, fill_pause_page: 10 } as Record<string, number>)[sk.autonomy_level];
  const earned = need !== undefined && sk.clean_run_count >= need;
  const hint = ((await rig.app.locator("#raise-hint").textContent().catch(() => "")) ?? "").trim();
  if (enabled) {
    check(earned, `Raise is enabled only with the clean runs earned (${sk.clean_run_count} of ${need})`);
    await btn.click();
    await sleep(2000);
    const [now] = await q("select autonomy_level, clean_run_count from skills where subagent_id=$1 and status='approved' order by version desc limit 1", [sk.subagent_id]);
    check(LEVELS.indexOf(now.autonomy_level) === LEVELS.indexOf(sk.autonomy_level) + 1 && now.clean_run_count === 0, `Raised the skill one level in the UI: ${sk.autonomy_level} -> ${now.autonomy_level}; clean runs back to 0`, `${now.clean_run_count} clean runs`);
    await shot(rig.app, `${name}-skill-after`);
  } else check(!earned, `Raise is refused until the clean runs are earned (button disabled at ${sk.clean_run_count} of ${need ?? "-"}; hint "${hint.slice(0, 30)}")`);
  await rig.close();
  await db.end();
  process.exit(0);
}

/** Client page: upload the synthetic documents the recipe's UPLOAD steps need. */
async function docs(): Promise<void> {
  const rig = await launch(name);
  await signIn(rig, EMAIL, PASSWORD);
  const [c] = await q("select c.id from clients c join users u on u.id=c.user_id where u.email=$1 and c.display_name=$2", [EMAIL, CLIENT]);
  await rig.app.goto(`${APP}/clients/${c.id}`);
  const jpg = path.join(OUT, "photo.jpg");
  await rig.app.screenshot({ path: jpg, type: "jpeg", quality: 40, clip: { x: 0, y: 0, width: 200, height: 200 } });
  for (const [key, file] of [["docs.photo", jpg], ["docs.authorisation", SYNTH.PDF], ["docs.address_proof", SYNTH.PDF], ["docs.bank_proof", SYNTH.PDF]] as const) {
    const [have] = await q("select count(*)::int n from documents where client_id=$1 and key=$2", [c.id, key]);
    if (have.n > 0) continue;
    await rig.app.locator("#doc-key").selectOption(key);
    await rig.app.locator("#doc-file").setInputFiles(file);
    await rig.app.getByRole("button", { name: "Upload", exact: true }).click();
    const ok = await rig.app.getByText("Document uploaded.").waitFor({ timeout: 15_000 }).then(() => true, () => false);
    check(ok, `Uploaded synthetic ${key} on the client page`);
    await sleep(500);
  }
  await rig.close();
  await db.end();
  process.exit(0);
}

async function auto(): Promise<void> {
  const rig = await setup();
  try {
    // E2E_DRIFT: simulator drift names (apps/simulator/src/drift.ts) for this browser session, e.g. rename_label.
    await rig.sim.goto(`${SIM}/login${process.env.E2E_DRIFT ? `?drift=${process.env.E2E_DRIFT}` : ""}`);
    await rig.sim.bringToFront();
    await toolbarClick(rig.ctx, rig.extId, rig.sim);
    say("INFO", "Toolbar icon clicked on the portal tab (CDP Extensions.triggerAction): Chrome's activeTab grant");
    const runId = await startFromChat(rig);
    await sleep(4000);
    const s0 = await dbState(runId);
    const ps0 = await panelState(rig);
    check(s0.mode === "autofill" && s0.autonomy_level !== "suggest", `Run is in Autofill mode at ${s0.autonomy_level}`, `${s0.mode} / ${s0.autonomy_level}`);
    check(!ps0.sheetVisible, "Side panel shows no Copy sheet in Autofill mode");
    if (process.env.E2E_DRIFT) { await drift(rig, runId); return; }
    let shots = 0;
    const o = await drive(rig, runId, { auto: true, maxS: 1500, onTick: async (page, n) => { if (n % 4 === 0 && shots++ < 50) { await shot(rig.panel, `${name}-10-panel-${String(n).padStart(3, "0")}`); await shot(rig.sim, `${name}-10-sim-${String(n).padStart(3, "0")}-${page.replace(/\W+/g, "_")}`); } } });
    if (s0.autonomy_level === "fill_all_review") {
      // Fill all, review before submit: no end-of-page pause, one review stop on the submit page before the SUBMIT gate.
      const at = o.gates.findIndex((g) => g.path === "/registration/submit");
      check(o.stops.length === 1 && o.stops[0] === "ready_to_submit@/registration/submit", "fill_all_review: one stop only, the review stop (ready to submit) on the submit page", o.stops.join(", "));
      const [g] = await q<{ opened: Date }>("select opened_at opened from gate_events where run_id=$1 and kind='SUBMIT'", [runId]);
      const [r] = await q<{ at: Date }>("select at from audit_log where action='run.resume' and target like $1 order by seq limit 1", [`${runId}%`]);
      check(at >= 0 && !!g && !!r && g.opened >= r.at, "fill_all_review: the SUBMIT gate opened only after the human resumed from the review stop", `gate ${g?.opened?.toISOString?.()}, resume ${r?.at?.toISOString?.()}`);
    }
    await report(rig, o, { auto: true, withGrant: true });
  } catch (e) {
    say("FAIL", `Scenario crashed: ${String(e).split("\n")[0]!.slice(0, 90)}`);
    console.error(e);
  } finally {
    await finish(rig);
  }
}

/**
 * `auto` with E2E_DRIFT (a portal release mid-skill): new page signature -> pause, the skill drops one level (R16),
 * no AI call; once the run is in the repair pause it must stay there across Resume (A-76).
 */
async function drift(rig: Rig, runId: string): Promise<void> {
  const pauses = async () => (await q<{ target: string }>("select target from audit_log where action='run.pause' and target like $1 order by seq", [`${runId}%`])).map((r) => r.target.slice(runId.length).replace(/^\s*·\s*/, ""));
  const [sk0] = await q<{ id: string; autonomy_level: string }>("select s.id, s.autonomy_level from runs r join skills s on s.id=r.skill_id where r.id=$1", [runId]);
  const [ai0] = await q<{ n: number }>("select count(*)::int n from ai_usage a join users u on u.id=a.user_id where u.email=$1", [EMAIL]);
  let repair = false;
  const o = await drive(rig, runId, { auto: true, maxS: 600, onTick: async () => { repair = (await pauses()).some((d) => d.startsWith("Skill needs repair")); }, until: (_p, s) => repair && s.status === "paused" });
  const first = await pauses();
  say("INFO", `Pauses of the run so far: ${first.map((d) => d.split(":")[0]).join(" | ")}`);
  check(first.some((d) => /new page signature/.test(d)), "Drift: the run paused on the new page signature", first.join(" | ").slice(0, 120));
  const [sk1] = await q<{ autonomy_level: string }>("select autonomy_level from skills where id=$1", [sk0.id]);
  const LEVELS = ["suggest", "fill_pause_page", "fill_all_review"];
  check(LEVELS.indexOf(sk1.autonomy_level) === LEVELS.indexOf(sk0.autonomy_level) - 1, `Drift: the skill dropped one level (${sk0.autonomy_level} -> ${sk1.autonomy_level})`);
  const downs = await q("select target from audit_log where action='skill.autonomy.down' and target like $1", [`%${runId}%`]);
  check(downs.length === 1, "Drift: one skill.autonomy.down audit row for the run", `${downs.length}`);
  check(repair && o.final.status === "paused", "Drift: the run is paused with 'Skill needs repair'", `${o.final.status}`);
  for (const n of [1, 2]) {
    await rig.app.goto(`${APP}/runs/${runId}`);
    const before = (await pauses()).length;
    await rig.app.getByRole("button", { name: "Resume" }).click();
    await sleep(15_000);
    const s = await dbState(runId);
    const all = await pauses();
    await rig.app.goto(`${APP}/runs/${runId}`);
    const text = (await rig.app.locator("main").textContent()) ?? "";
    await shot(rig.app, `${name}-repair-after-resume-${n}`);
    check(s.status === "paused" && all.length > before && all.at(-1)!.startsWith("Skill needs repair") && /Skill needs repair/.test(text),
      `Drift: after Resume ${n} the run is paused again with 'Skill needs repair' (run page says so)`, `${s.status}, ${all.length - before} new pauses, last "${(all.at(-1) ?? "").slice(0, 40)}"`);
  }
  readDos(await rig.drainFrames(), o.dos, {});
  const onGate = o.dos.filter((d) => d.gateControl && d.result === "ok");
  check(onGate.length === 0, "R1: no act ran on a gate control", onGate.map((d) => `${d.op} ${d.step}`).join(", "));
  const [ai1] = await q<{ n: number }>("select count(*)::int n from ai_usage a join users u on u.id=a.user_id where u.email=$1", [EMAIL]);
  const aiSteps = await q("select step_id from run_steps where run_id=$1 and (tier='T3_ai' or method='ai' or ai_turns > 0)", [runId]);
  check(ai1.n === ai0.n && aiSteps.length === 0, "Drift: no AI call (no new ai_usage row, no AI step row)", `${ai1.n - ai0.n} rows, ${aiSteps.length} steps`);
  const steps = await q("select step_id, ok, method, tier, failure_class from run_steps where run_id=$1 order by created_at", [runId]);
  fs.writeFileSync(path.join(OUT, `${name}.summary.json`), JSON.stringify({ runId, final: await dbState(runId), pauses: await pauses(), steps, panelGates: o.gates, helped: o.helped, dos: o.dos }, null, 1));
  await leakScan(rig, runId);
  // Leave nothing live behind: stop the paused run.
  await rig.app.goto(`${APP}/runs/${runId}`);
  rig.app.once("dialog", (d) => void d.accept());
  await rig.app.getByRole("button", { name: /^Stop/ }).first().click().catch(() => undefined);
  await sleep(2000);
}

/** Teach: record a short flow on the simulator, upload the trace, ask for the recipe (the AI step; no key = fails closed). */
async function teach(): Promise<void> {
  const rig = await setup();
  try {
    const val = humanValues(clientIdx);
    await rig.sim.goto(`${SIM}/login`);
    await rig.app.bringToFront();
    await rig.app.goto(`${APP}/teach`);
    await rig.app.locator("#clientId").selectOption({ label: CLIENT });
    await rig.app.getByRole("button", { name: "Open Teach session" }).click();
    await rig.app.waitForURL(/\/teach\/[0-9a-f-]{36}/, { timeout: 20_000 });
    const sessionId = rig.app.url().split("/teach/")[1]!.slice(0, 36);
    await rig.app.getByRole("button", { name: "Start recording" }).click();
    const recording = await rig.app.getByText("Recording. Press Stop when the task is done.").waitFor({ timeout: 15_000 }).then(() => true, () => false);
    check(recording, "Teach page started the recorder on the simulator tab", recording ? "" : ((await rig.app.locator("[role=alert]").first().textContent().catch(() => "")) ?? ""));
    await shot(rig.panel, `${name}-panel-recording`);
    const ps = await panelState(rig);
    say("INFO", `Side panel while recording: run line "${ps.run.slice(0, 50)}", Your turn ${ps.gate ? "shown" : "hidden"}`);
    // The panel's Teach section: state, a count and Stop; never an event, a label or a value.
    const teachPanel = () => rig.panel.eval<{ shown: boolean; state: string; count: string; stop: boolean; all: string }>(`(() => { const s = document.getElementById("teach"), t = (id) => document.getElementById(id).textContent.trim();
      return { shown: !s.hidden, state: t("teach-state"), count: t("teach-count"), stop: !document.getElementById("teach-stop").disabled, all: document.body.innerText }; })()`);
    const tp0 = await teachPanel();
    check(tp0.shown && /Recording your steps/.test(tp0.state) && tp0.stop, "Side panel Teach section shows 'Recording your steps' with Stop enabled", `${tp0.shown} "${tp0.state}"`);
    await rig.sim.bringToFront();
    // The demonstration: log in, OTP, New Registration, Part A fields (gates included).
    for (let i = 0; i < 6; i++) {
      const page = new URL(rig.sim.url()).pathname;
      if (page === "/registration/partA/otp") break;
      const n = await humanFill(rig.sim, val);
      const did = await clickPrimary(rig.sim, false);
      say("INFO", `Teach demo on ${page}: typed ${n} fields, ${did.split(":")[0]}`);
      await sleep(800);
    }
    await shot(rig.sim, `${name}-sim-demo-end`);
    const tp1 = await teachPanel();
    await shot(rig.panel, `${name}-panel-recording-end`);
    check(Number(/^(\d+) steps? recorded/.exec(tp1.count)?.[1] ?? 0) > 0, "Side panel Teach section counts the recorded steps", tp1.count);
    check(canaryHits(tp1.all).length === 0 && !/Legal Name|Permanent Account/.test(tp1.all), "Side panel shows no event content while recording (no value, no field label)");
    await rig.app.bringToFront();
    await rig.app.getByRole("button", { name: "Stop", exact: true }).click();
    await rig.app.getByText(/Add your Anthropic API key|Write recipe/).first().waitFor({ timeout: 30_000 }).catch(() => undefined);
    await sleep(1500);
    await shot(rig.app, `${name}-teach-after-stop`);
    const [row] = await q("select status, trace_key, draft from teach_sessions where id=$1", [sessionId]);
    check(!!row?.trace_key, "Trace uploaded for the Teach session", `status ${row?.status}`);
    const blobDir = path.join(REPO, "apps/web/.data/blobs");
    const file = [path.join(blobDir, row?.trace_key ?? "x"), path.join(REPO, ".data/blobs", row?.trace_key ?? "x")].find((f) => fs.existsSync(f));
    if (file) {
      const raw = fs.readFileSync(file, "utf8");
      fs.writeFileSync(path.join(OUT, `${name}.trace.json`), raw);
      let events = 0;
      try { events = (JSON.parse(raw) as { events: unknown[] }).events.length; } catch { /* encrypted or not JSON: counted as 0 */ }
      check(events > 5, `Stored trace has ${events} events`);
      check(canaryHits(raw).length === 0, "Stored trace holds no client value", `${canaryHits(raw).length} canary hits`);
    } else say("INFO", `Trace blob ${row?.trace_key} is not a plain local file; content not scanned`);
    const text = (await rig.app.locator("main").textContent()) ?? "";
    const why = /Add your Anthropic API key in Settings/.test(text) ? "no key" : /looked like it held personal data/.test(text) ? "request scan blocked it" : "";
    check(row?.status === "failed" && why !== "", `Recipe writing needs the AI and fails closed with a clear message (${why || "none"})`, `status ${row?.status}`);
    check(!(await teachPanel()).shown, "Stop in the app closes the side panel Teach section");
    // A second session, stopped from the side panel.
    await rig.app.goto(`${APP}/teach`);
    await rig.app.locator("#clientId").selectOption({ label: CLIENT });
    await rig.app.getByRole("button", { name: "Open Teach session" }).click();
    await rig.app.waitForURL((u) => /\/teach\/[0-9a-f-]{36}/.test(u.pathname) && !u.pathname.includes(sessionId), { timeout: 20_000 });
    const session2 = rig.app.url().split("/teach/")[1]!.slice(0, 36);
    await rig.app.getByRole("button", { name: "Start recording" }).click();
    await rig.panel.waitFor(`!document.getElementById("teach").hidden`, 15_000);
    await rig.sim.bringToFront();
    await rig.sim.goto(`${SIM}/registration/partA`);
    await humanFill(rig.sim, val);
    await sleep(1500);
    await rig.panel.click("#teach-stop");
    const closed = await rig.panel.waitFor(`document.getElementById("teach").hidden`, 20_000);
    const said = await rig.panel.eval<string>(`document.getElementById("turn-live").textContent.trim()`);
    await shot(rig.panel, `${name}-panel-after-panel-stop`);
    const [row2] = await q("select status, trace_key from teach_sessions where id=$1", [session2]);
    check(closed && /Recording stopped and sent/.test(said) && !!row2?.trace_key && row2.status === "uploaded", "Stop recording in the side panel: section closes, says so, trace uploaded", `closed ${closed}, "${said.slice(0, 40)}", status ${row2?.status}`);
    await rig.app.bringToFront();
    const appSaw = await rig.app.getByRole("button", { name: /^Write recipe/ }).waitFor({ timeout: 15_000 }).then(() => true, () => false);
    check(appSaw, "The app's Teach page notices the panel Stop (offers Write recipe)");
    // The home chat needs the AI for a message no keyword places: without a key it must say so.
    await rig.app.goto(`${APP}/`);
    await rig.app.locator("#ask").fill("what should I do next week");
    await rig.app.locator("#ask").press("Enter");
    const card = await rig.app.getByText("Add your Anthropic API key in Settings").last().waitFor({ timeout: 20_000 }).then(() => true, () => false);
    check(card, "Chat message that needs the AI: error card asks for the Anthropic API key (no call made)");
    const [usage] = await q("select count(*)::int n, coalesce(sum(input_t + output_t),0)::int tok from ai_usage a join users u on u.id=a.user_id where u.email=$1", [EMAIL]);
    check(usage.tok === 0, "No AI tokens were ever spent by the test user", `${usage.n} ai_usage rows, ${usage.tok} tokens`);
  } catch (e) {
    say("FAIL", `Scenario crashed: ${String(e).split("\n")[0]!.slice(0, 90)}`);
    console.error(e);
  } finally {
    await finish(rig);
  }
}

const storage = async <T>(rig: Rig, key: string): Promise<T | undefined> =>
  ((await (await rig.sw()).evaluate(`chrome.storage.session.get(${JSON.stringify(key)})`)) as Record<string, T>)[key];

/** Flow 6: reload, tab close, app sign-out, extension idle logout and (with E2E_ENGINE_RESTART) an engine restart, mid-run. */
async function robust(): Promise<void> {
  const rig = await setup();
  const restartCmd = process.env.E2E_ENGINE_RESTART;
  try {
    await rig.sim.goto(`${SIM}/login`);
    const runId = await startFromChat(rig);
    const at = (p: string) => (page: string) => page === p;
    await drive(rig, runId, { auto: false, until: at("/registration/partA") });

    // 1. Reload the portal page with three fields typed.
    await drive(rig, runId, { auto: false, maxS: 12, skip: (n) => !["state", "district", "legal_name"].includes(n), until: (_p, s) => s.confirmed_step_id === "partA.legal_name" });
    const before = await dbState(runId);
    await rig.sim.reload();
    await sleep(8000);
    await rig.drainFrames();
    const polled = rig.allFrames.slice(-6).some((f) => f.dir === "out" && f.raw.t === "snapshot");
    const afterReload = await dbState(runId);
    check(polled && /Connected/.test((await panelState(rig)).run) && afterReload.confirmed_step_id === before.confirmed_step_id && afterReload.status === before.status,
      "Portal page reload mid-run: run stays connected, snapshots go on, ticked steps stay ticked", `${before.confirmed_step_id} -> ${afterReload.confirmed_step_id}, ${afterReload.status}`);

    if (restartCmd) {
      // 2. Engine restart with a gate open (private engine behind the test proxy; the live app is not touched).
      await drive(rig, runId, { auto: false, until: (_p, _s, gate) => /Captcha/.test(gate ?? "") });
      const b = await dbState(runId);
      execSync(restartCmd, { stdio: "ignore" });
      say("INFO", "Private engine restarted with the Captcha gate open");
      const back = await rig.panel.waitFor(`/Connected to the run/.test(document.getElementById("run-status").textContent)`, 90_000);
      await sleep(4000);
      const a = await dbState(runId);
      const ps = await panelState(rig);
      check(back && a.openGate === b.openGate && /Captcha/.test(ps.gate ?? ""), "Engine restart mid-run: the extension reconnects, the open gate is still shown, no step is lost", `gate ${b.openGate} -> ${a.openGate}, panel ${ps.gate}, confirmed ${b.confirmed_step_id} -> ${a.confirmed_step_id}`);
    }

    // 3. Close the portal tab at the TRN login page, then open it again.
    await drive(rig, runId, { auto: false, until: at("/registration/trn") });
    await sleep(4000);
    await rig.sim.close();
    await sleep(8000);
    const closed = await panelState(rig);
    const sClosed = await dbState(runId);
    check(!["failed", "stopped"].includes(sClosed.status), "Portal tab closed mid-run: the run waits, it does not fail", `${sClosed.status}, panel: ${closed.run} / ${closed.evidence}`);
    check(/no portal tab/.test(closed.evidence ?? ""), "Side panel says there is no portal tab", closed.evidence ?? "");
    rig.sim = await rig.ctx.newPage();
    await rig.sim.goto(`${SIM}/registration/trn`);
    await sleep(6000);
    await drive(rig, runId, { auto: false, until: at("/registration/partB/business") });
    check((await dbState(runId)).confirmed_step_id?.startsWith("trn.") || (await dbState(runId)).confirmed_step_id?.startsWith("applications.") || false, "Portal tab reopened: the extension takes the new tab and the run goes on", (await dbState(runId)).confirmed_step_id ?? "");

    // 4. The app signs the user out (30 idle minutes) while the user works in the portal.
    const ended = await expireWebSessions(EMAIL);
    const s1 = await dbState(runId);
    await drive(rig, runId, { auto: false, until: at("/registration/partB/promoters") });
    const s2 = await dbState(runId);
    check(ended > 0 && s2.confirmed_step_id !== s1.confirmed_step_id && s2.status !== "failed", "App session expired mid-run: the run goes on in the extension (steps keep ticking)", `${s1.confirmed_step_id} -> ${s2.confirmed_step_id}`);
    await rig.app.goto(`${APP}/runs/${runId}`);
    check(/\/login\?next=/.test(rig.app.url()), "The app asks to sign in again and remembers the run page", rig.app.url().replace(APP, ""));
    await rig.app.getByLabel("Email").fill(EMAIL);
    await rig.app.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await rig.app.getByRole("button", { name: /sign in|log in/i }).click();
    await rig.app.waitForURL(new RegExp(`/runs/${runId}`), { timeout: 20_000 }).catch(() => undefined);
    check(rig.app.url().includes(`/runs/${runId}`), "After sign-in the app is back on the live run page", rig.app.url().replace(APP, ""));

    // 5. Does a run page left open keep the web session alive with no user input? (docs/11 T6)
    const exp = async () => (await q<{ e: string }>("select max(expires_at)::text e from sessions s join users u on u.id=s.user_id where u.email=$1", [EMAIL]))[0]!.e;
    const e1 = await exp();
    await sleep(75_000);
    const e2 = await exp();
    say("INFO", `Run page open, no input for 75 s: session expiry ${e1 === e2 ? "did not move" : "moved forward (the page's 5 s refresh slides it)"}`);
    fs.writeFileSync(path.join(OUT, `${name}.session-slide.txt`), `${e1}\n${e2}\n`);

    // 6. Work in the portal counts as extension activity (T6): typing moves lastActivity without a panel click.
    await rig.sim.bringToFront();
    await (await rig.sw()).evaluate(`chrome.storage.session.set({ lastActivity: Date.now() - 29 * 60000 })`);
    await drive(rig, runId, { auto: false, maxS: 14, skip: (n) => !/first_name|last_name/.test(n), until: () => false });
    const la = (await storage<number>(rig, "lastActivity")) ?? 0;
    check(Date.now() - la < 60_000, "Typing in the portal during a run counts as activity for the extension idle logout", `lastActivity ${Math.round((Date.now() - la) / 60000)} min old`);

    // 7. Extension idle logout mid-run, then pair again and take the run back.
    await (await rig.sw()).evaluate(`chrome.storage.session.set({ lastActivity: Date.now() - 31 * 60000 })`);
    let out = false;
    for (let i = 0; i < 45 && !out; i++) { await sleep(1000); out = (await storage(rig, "device")) === undefined; }
    const sIdle = await dbState(runId);
    const psIdle = await panelState(rig);
    await shot(rig.panel, `${name}-panel-idle-logout`);
    check(out, "Extension idle logout: after 30 idle minutes the device token is dropped (30 s tick)");
    check(!["failed", "stopped", "done"].includes(sIdle.status), "The run is kept on the server after the extension signed out", sIdle.status);
    say("INFO", `Side panel after idle logout: run line "${psIdle.run.slice(0, 60)}"`);
    check(await pairDevice(rig, `e2e ${name} again`), "Paired the extension again");
    await rig.app.goto(`${APP}/runs/${runId}`);
    const follow = rig.app.getByRole("button", { name: "Open in extension" });
    if (await follow.count()) {
      await follow.click();
      await rig.app.getByText(/The extension picked it up/).waitFor({ timeout: 15_000 }).catch(() => undefined);
    }
    const took = await rig.panel.waitFor(`/Connected to the run/.test(document.getElementById("run-status").textContent)`, 20_000);
    check(took, "Run page 'Open in extension' hands the live run back to the paired extension", (await panelState(rig)).run);
    await shot(rig.app, `${name}-run-page-follow`);

    // 8. Finish the run.
    const o = await drive(rig, runId, { auto: false });
    check(o.final.status === "done", "After all of it the run still reaches done", `${o.final.status} at ${o.final.confirmed_step_id}`);
    const okRows = await q<{ step_id: string }>("select step_id from run_steps where run_id=$1 and ok", [runId]);
    const branch = DSC ? "submit.dsc" : "submit.evc";
    if (restartCmd) check(okRows.some((r) => r.step_id === branch), `The signing step the human did (${branch}) has a step row (engine fix)`);
    await leakScan(rig, runId);
  } catch (e) {
    say("FAIL", `Scenario crashed: ${String(e).split("\n")[0]!.slice(0, 90)}`);
    console.error(e);
  } finally {
    await finish(rig);
  }
}

async function report(rig: Rig, o: Outcome, opts: { auto: boolean; withGrant: boolean }): Promise<void> {
  const dsc = DSC;
  const { runId } = o;
  check(o.final.status === "done", "Run reached done", `${o.final.status}, confirmed ${o.final.confirmed_step_id}, open gate ${o.final.openGate}`);
  const steps = await q<{ step_id: string; ok: boolean; method: string; tier: string; failure_class: string | null }>("select step_id, ok, method, tier, failure_class from run_steps where run_id=$1 order by created_at", [runId]);
  const okSteps = new Set(steps.filter((s) => s.ok).map((s) => s.step_id));
  const notOk = ACTIVE.map((s) => s.id).filter((id) => !okSteps.has(id));
  const branch = dsc ? "submit.dsc" : "submit.evc";
  check(notOk.length === 0, `Every step of the client's active recipe ticked (${okSteps.size} of ${ACTIVE.length} of ${RECIPE.steps.length})`, `no ok row: ${notOk.slice(0, 8).join(", ")}`);
  check(okSteps.has(branch), `The signing step the human did (${branch}) has a step row`, "gate row only, no run_steps row");
  const active = new Set(ACTIVE.map((s) => s.id));
  const offRows = [...new Set(steps.map((s) => s.step_id).filter((id) => !active.has(id)))];
  check(offRows.length === 0, `No step of a branch that is off for this client has a step row (${RECIPE.steps.length - ACTIVE.length} steps off)`, offRows.slice(0, 8).join(", "));
  // The declaration sits with the signing buttons under the SUBMIT gate, so autofill hands over no other control.
  const want = EXPECT_GATES(dsc);
  const got = o.gates.map((g) => g.path);
  check(JSON.stringify(got) === JSON.stringify(want), `Your turn opened once per real gate or refused gate control (${want.length}), each needed Continue`, `got ${o.gates.map((g) => `${g.kind}@${g.path}`).join(", ")}`);
  const gateRows = await q<{ kind: string; step_id: string | null; closed: boolean }>("select kind, step_id, closed_at is not null closed from gate_events where run_id=$1 order by opened_at", [runId]);
  check(gateRows.every((g) => g.closed), `All ${gateRows.length} gate rows are closed`, gateRows.filter((g) => !g.closed).map((g) => g.kind).join(","));
  fs.writeFileSync(path.join(OUT, `${name}.summary.json`), JSON.stringify({ runId, final: o.final, steps, gateRows, panelGates: o.gates, helped: o.helped, dos: o.dos, ticked: [...o.ticked] }, null, 1));
  if (!opts.auto) {
    const binds = new Set(ACTIVE.flatMap((s) => (s.value ? [s.value] : [])));
    const missed = [...binds].filter((b) => !o.ticked.has(b));
    check(missed.length === 0, `All ${binds.size} sheet fields of the client's active steps showed Filled at some point`, `missing ${missed.length}`);
    check(o.dos.length === 0, "Suggest mode: the server sent no act other than WAIT", `${o.dos.length} acts`);
  } else {
    const typed = o.dos.filter((d) => d.hasValue && d.result === "ok");
    const onGate = o.dos.filter((d) => d.gateControl && d.result === "ok");
    check(typed.length > 0, `Autofill: code typed ${typed.length} values by swap-in (${o.dos.filter((d) => d.result === "ok").length} acts ran)`);
    check(onGate.length === 0, "R1: no act ran on a gate control", onGate.map((d) => `${d.op} ${d.step}`).join(", "));
    const refused = o.dos.filter((d) => d.result === "gate");
    say("INFO", `Acts the extension refused as gate controls: ${refused.length}; human helped ${o.helped.length} times`);
  }
  const ev = await q<{ kind: string; step_id: string | null }>("select kind, step_id from evidence where run_id=$1 order by created_at", [runId]);
  const missing = await q<{ target: string }>("select target from audit_log where action='run.evidence.missing' and target like $1", [`${runId}%`]);
  const ps = await panelState(rig).catch(() => null);
  if (opts.withGrant) {
    check(ev.some((e) => e.kind === "receipt"), "Acknowledgement page saved as a masked receipt screenshot", `${ev.length} evidence rows, ${missing.length} missing`);
    check(ev.some((e) => e.kind === "screenshot"), "Masked screenshot saved before final submit", ev.map((e) => e.kind).join(","));
  } else {
    check(ev.length === 0 && missing.length > 0, `No grant: no screenshot saved, ${missing.length} lost moments recorded (run.evidence.missing)`, `${ev.length} evidence rows`);
  }
  void ps;
  await appPages(rig, runId, /Done/);
  const evText = (await rig.app.locator("main").textContent()) ?? "";
  if (!opts.withGrant) check(/No screenshot|No receipt/.test(evText), "Evidence page lists the lost evidence moments");
  else check(/Receipt/.test(evText), "Evidence page lists the receipt");
  // Save the evidence PNGs for a look: every value field must be boxed.
  const evs = await q<{ id: string; kind: string; step_id: string | null }>("select id, kind, step_id from evidence where run_id=$1 order by created_at", [runId]);
  for (const [i, e] of evs.entries()) {
    const res = await rig.app.request.get(`${APP}/api/evidence/${e.id}`);
    if (res.ok()) fs.writeFileSync(path.join(OUT, `${name}-evidence-${i}-${e.kind}-${e.step_id ?? "none"}.png`), await res.body());
  }
  say("INFO", `Saved ${evs.length} evidence images of the run for inspection`);
  await leakScan(rig, runId);
}

async function finish(rig: Rig): Promise<void> {
  // Not script errors: a failed fetch (favicon, a poll while signed out), and the hydration warning Playwright's own
  // screenshot causes (it hides the caret with an inline style on a page still loading).
  const errs = rig.consoleErrors.filter((e) => !/Failed to load resource/.test(e) && !(/hydrated but some attributes/.test(e) && /caret-color/.test(e)));
  fs.writeFileSync(path.join(OUT, `${name}.console.txt`), rig.consoleErrors.join("\n"));
  check(errs.length === 0, "No console error in the worker, side panel or pages", errs[0]?.slice(0, 80) ?? "");
  await rig.panel.click("#unpair").catch(() => undefined); // leaves no live device token behind
  await sleep(500);
  await rig.close().catch(() => undefined);
  await db.end();
  const fails = results.filter((r) => r.mark === "FAIL");
  say(fails.length ? "FAIL" : "PASS", `Scenario ${name} finished: ${results.length - fails.length} checks passed, ${fails.length} failed`);
  process.exit(fails.length ? 1 : 0);
}

if (scenario === "pair") await finish(await setup());
else if (scenario === "suggest") await suggest(false);
else if (scenario === "suggest-evidence") await suggest(true);
else if (scenario === "auto") await auto();
else if (scenario === "robust") await robust();
else if (scenario === "teach") await teach();
else if (scenario === "raise") await raise();
else if (scenario === "docs") await docs();
else throw new Error(`unknown scenario ${scenario}`);
