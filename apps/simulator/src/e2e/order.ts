/// <reference lib="dom" />
// One real order end to end (Home order box -> saved subagent replay on the simulator), with the dev login bypass
// (Demo User) and automatic pairing. Run: E2E_OUT=.data/e2e/order-<time> E2E_SLOWMO=400 tsx src/e2e/order.ts
// Synthetic canary values only; the simulator on localhost only.
import fs from "node:fs";
import path from "node:path";
import { APP, EXT_ORIGIN, OUT, SIM, check, clickPrimary, db, humanFill, humanValues, launch, q, results, say, shot, sleep, type Rig } from "./lib.ts";

const ORDER = process.env.E2E_ORDER ?? "sim part a fill";
const SUBAGENT = "Sim part A fill";
const MAX_MS = Number(process.env.E2E_MAX_MS ?? 6 * 60_000);
const HOLD_MS = Number(process.env.E2E_HOLD_MS ?? 60_000);
const BANNED = /\b(commander|officer|soldier)s?\b/i;
const VALUES: [RegExp, string][] = [[/TRN|Temporary Reference/i, "TRN000000000001"], [/Legal Name/i, "Fakecorp Testing"]];
const notes: string[] = [];
const note = (s: string) => { notes.push(s); say("INFO", s); };
let n = 0;
const snap = async (rig: Rig, what: string, page: "app" | "sim" | "panel") => {
  const name = `${String(++n).padStart(2, "0")}-${what}`;
  await shot(page === "app" ? rig.app : page === "sim" ? rig.sim : rig.panel, name);
};
const bodyText = (rig: Rig, p: "app" | "sim") => (p === "app" ? rig.app : rig.sim).evaluate(() => document.body?.innerText ?? "").catch(() => "");
const panelText = (rig: Rig) => rig.panel.eval<string>("document.body.innerText").catch(() => "");
const banned = new Set<string>();
const scanBanned = (where: string, t: string) => { const m = BANNED.exec(t); if (m) banned.add(`${where}: "${t.slice(Math.max(0, m.index - 40), m.index + 30).replace(/\s+/g, " ")}"`); };

async function main(): Promise<void> {
  const started = new Date();
  const [demo] = await q<{ id: string }>("select id from users where email='demo@example.invalid'");
  const rig = await launch("order");
  try {
    check(`chrome-extension://${rig.extId}` === EXT_ORIGIN, "Extension id matches EXTENSION_ORIGIN", rig.extId);
    // 1. Pairing with zero clicks: open Home, wait for the status line.
    await rig.app.goto(`${APP}/`);
    const line = rig.app.locator("p.shell-ext-link");
    let said = "";
    for (const until = Date.now() + 45_000; Date.now() < until; await sleep(1000)) {
      said = ((await line.textContent().catch(() => "")) ?? "").trim();
      if (/connected/i.test(said)) break;
    }
    const panelPaired = await rig.panel.waitFor("!document.getElementById('paired').hidden", 10_000);
    check(/Extension connected/i.test(said) && panelPaired, "Pairing with zero clicks", `line "${said}", panel paired ${panelPaired}`);
    await snap(rig, "home-before", "app");
    await snap(rig, "panel-paired", "panel");
    scanBanned("Home", await bodyText(rig, "app"));
    scanBanned("panel", await panelText(rig));

    // 2. Allowed site: localhost is implicit outside production (allowlist route); look at Settings › Sites I allow.
    await rig.app.goto(`${APP}/settings#sites`);
    await rig.app.waitForLoadState("networkidle").catch(() => undefined);
    const sites = await rig.app.locator("#sites").innerText().catch(() => "");
    note(`Settings Sites lists localhost: ${/localhost/.test(sites)}`);
    await snap(rig, "settings-sites", "app");
    scanBanned("Settings", await bodyText(rig, "app"));
    const hosts = await rig.panel.eval<string>(`[...document.querySelectorAll("#hosts li")].map((li) => li.textContent.trim()).join(" | ")`);
    note(`Side panel allowed sites: ${hosts}`);

    // 3. The order on Home.
    await rig.app.goto(`${APP}/`);
    await rig.app.waitForLoadState("networkidle").catch(() => undefined);
    const savedShown = (await bodyText(rig, "app")).includes(SUBAGENT);
    note(`Home saved list shows "${SUBAGENT}": ${savedShown}`);
    const [before] = await q<{ n: number }>("select count(*)::int n from runs where user_id=$1", [demo!.id]);
    await rig.app.locator("#order").click();
    await rig.app.locator("#order").pressSequentially(ORDER, { delay: 60 });
    await snap(rig, "home-order-typed", "app");
    await rig.app.locator("#order").press("Enter");
    let runId = "";
    for (const until = Date.now() + 30_000; Date.now() < until && !runId; await sleep(500)) {
      const r = await q<{ id: string; n: number }>("select id from runs where user_id=$1 and created_at > $2 order by created_at desc limit 1", [demo!.id, started]);
      runId = r[0]?.id ?? "";
    }
    const [after] = await q<{ n: number }>("select count(*)::int n from runs where user_id=$1", [demo!.id]);
    await sleep(1500);
    await snap(rig, "home-after-order", "app");
    const homeAfter = await bodyText(rig, "app");
    scanBanned("Home after order", homeAfter);
    const choiceCard = /choose an agent|which agent|pick a subagent|teach/i.test(homeAfter);
    const [run] = runId ? await q<{ mode: string; status: string; sub: string }>("select r.mode, r.status, s.name sub from runs r left join skills k on k.id=r.skill_id left join subagents s on s.id=k.subagent_id where r.id=$1", [runId]) : [];
    check(!!run && run.mode === "replay" && run.sub === SUBAGENT && !choiceCard, "Order started the saved subagent, no agent choice card",
      `runs ${before!.n}->${after!.n}, run ${runId || "none"} mode ${run?.mode} subagent ${run?.sub} choiceCard ${choiceCard}`);
    if (!runId) { note(`Home after order: ${homeAfter.slice(0, 600).replace(/\s+/g, " ")}`); return; }

    // 4. Watch and act as the human at gates.
    const val = humanValues(0);
    const seenLines = new Set<string>();
    let lastPanel = "";
    let lastStatus = "";
    let stuckAt = "";
    let actedGate = "";
    let simOpened = false;
    let mascot = "";
    for (const until = Date.now() + MAX_MS; Date.now() < until; await sleep(1500)) {
      const [r] = await q<{ status: string; tokens: number }>("select status, coalesce(tokens_total,0)::int tokens from runs where id=$1", [runId]);
      const gates = await q<{ id: string; kind: string; step_id: string }>("select id, kind, step_id from gate_events where run_id=$1 and closed_at is null", [runId]);
      const steps = await q<{ step_id: string; ok: boolean; method: string; failure_class: string | null }>("select step_id, ok, method, failure_class from run_steps where run_id=$1 order by created_at", [runId]);
      const lines = await rig.app.locator(".live-line").allInnerTexts().catch(() => [] as string[]);
      for (const l of lines) if (!seenLines.has(l)) { seenLines.add(l); note(`live line: ${l.replace(/\s+/g, " ")}`); }
      const ps = await rig.panel.eval<{ run: string; who: string; img: string; turn: string | null; stuck: string | null; live: string; steps: string; primary: string }>(`(() => {
        const t = (id) => (document.getElementById(id)?.textContent ?? "").trim();
        const vis = (id) => !!document.getElementById(id) && !document.getElementById(id).hidden;
        return { run: t("run-h"), who: vis("who") ? t("who-sub") : "", img: vis("who") ? document.getElementById("who-img").getAttribute("src") : "",
          turn: vis("your-turn") ? t("turn-title") + " / " + t("turn-kind") : null, stuck: vis("stuck") ? t("stuck-title") : null,
          live: t("live"), steps: t("steps-list").slice(0, 300), primary: vis("btn-primary") ? t("btn-primary") : "" };
      })()`).catch(() => null);
      if (ps?.img) mascot = ps.img;
      const pkey = JSON.stringify(ps);
      const simUrl = rig.ctx.pages().map((p) => p.url()).filter((u) => u.startsWith(SIM));
      if (simUrl.length && !simOpened) { simOpened = true; note(`simulator tab opened: ${simUrl.join(", ")}`); }
      if (pkey !== lastPanel || r!.status !== lastStatus) {
        lastPanel = pkey; lastStatus = r!.status;
        note(`status ${r!.status} tokens ${r!.tokens} gates [${gates.map((g) => `${g.kind}@${g.step_id}`).join(",")}] steps [${steps.map((s) => `${s.step_id}:${s.ok ? "ok" : s.failure_class}:${s.method}`).join(" ")}] panel ${JSON.stringify(ps)} sim ${simUrl.join(",")}`);
        await snap(rig, `panel-${r!.status}`, "panel");
        await snap(rig, `app-${r!.status}`, "app");
        scanBanned("panel", await panelText(rig));
        scanBanned("Home", await bodyText(rig, "app"));
      }
      if (["done", "failed", "stopped", "cancelled"].includes(r!.status)) break;

      // A value card in the chat: type canary values, save and continue.
      const valueForm = rig.app.locator("form.tpl-form").filter({ has: rig.app.getByRole("button", { name: "save and continue" }) }).last();
      const md = gates.find((g) => g.kind === "MISSING_DATA");
      if (md && actedGate !== md.id && await valueForm.count() && await valueForm.isVisible().catch(() => false)) {
        actedGate = md.id;
        const labels = await valueForm.locator("label").allInnerTexts();
        await snap(rig, "app-value-card", "app");
        for (const [i, lab] of labels.entries()) {
          const v = VALUES.find(([re]) => re.test(lab))?.[1] ?? "Synthetic";
          const inp = valueForm.locator(".field").nth(i).locator("input, select");
          if (await inp.evaluate((e) => e.tagName === "SELECT")) await inp.selectOption({ index: 1 });
          else await inp.fill(v);
        }
        note(`value card asked for: ${labels.join(", ")} (typed canary values)`);
        await valueForm.getByRole("button", { name: "save and continue" }).click();
        await sleep(2500);
        continue;
      }

      if (ps?.stuck) { stuckAt = ps.stuck; note(`stuck: ${ps.stuck}`); await snap(rig, "sim-stuck", "sim"); break; }
      // A gate: act on the simulator tab as the human, then continue in the side panel.
      if (gates.length && ps?.turn) {
        const key = `${gates[0]!.kind}@${gates[0]!.step_id}`;
        if (actedGate === gates[0]!.id || gates[0]!.kind === "MISSING_DATA") continue;
        actedGate = gates[0]!.id;
        const simPage = rig.ctx.pages().find((p) => p.url().startsWith(SIM));
        if (!simPage) { note(`gate ${key} but no simulator tab`); continue; }
        await simPage.bringToFront();
        await shot(simPage, `${String(++n).padStart(2, "0")}-sim-gate-${gates[0]!.kind}-${gates[0]!.step_id}`);
        const path0 = new URL(simPage.url()).pathname;
        if (path0 === "/registration/trn") {
          // TRN login: the TRN Orchesh typed is from an old simulator session (a TRN is valid only in the session that
          // made it). This session never generated one, so a TRN login cannot work: the human goes to Part A instead.
          const typed = await simPage.locator("input[name=trn]").inputValue().catch(() => "");
          note(`gate ${key} on TRN login: field holds "${typed}" typed by Orchesh; this sim session has no TRN, so the human goes Dashboard -> New Registration`);
          await simPage.goto(`${SIM}/dashboard`);
          await simPage.getByRole("link", { name: "New Registration" }).first().click();
          await simPage.waitForLoadState("load");
          note(`human now on ${new URL(simPage.url()).pathname}`);
        } else if (gates[0]!.kind === "BLOCKED" && !/\/registration\/partA$/.test(path0)) {
          note(`gate ${key} BLOCKED on ${path0}: no honest human action known; stopping here`);
          await shot(simPage, `${String(++n).padStart(2, "0")}-sim-blocked-${gates[0]!.step_id}`);
          break;
        } else if (gates[0]!.kind === "BLOCKED") {
          note(`gate ${key} BLOCKED on Part A: human checks the form is up and continues (does not fill it)`);
        } else {
          const filled = await humanFill(simPage, val, { skip: (c) => c.name === "trn" });
          const did = await clickPrimary(simPage, false);
          note(`gate ${key}: human filled ${filled} field(s), ${did}`);
        }
        await shot(simPage, `${String(++n).padStart(2, "0")}-sim-after-${gates[0]!.kind}-${gates[0]!.step_id}`);
        await rig.panel.click("#btn-primary").catch((e) => note(`continue click failed: ${String(e)}`));
        note(`pressed "${ps.primary}" in the side panel`);
        await sleep(2000);
      }
    }
    const simPage = rig.ctx.pages().find((p) => p.url().startsWith(SIM));
    if (simPage) { await shot(simPage, `${String(++n).padStart(2, "0")}-sim-end`); scanBanned("simulator", await bodyText(rig, "sim")); }
    await snap(rig, "panel-end", "panel");
    await rig.app.bringToFront();
    await snap(rig, "app-end", "app");
    const [end] = await q<{ status: string; tokens: number; loop: string }>("select status, coalesce(tokens_total,0)::int tokens, left(coalesce(loop_state::text,''),600) loop from runs where id=$1", [runId]);
    const usage = await q<{ purpose: string; model: string; i: number; o: number }>("select purpose, model, input_t i, output_t o from ai_usage where user_id=$1 and created_at > $2", [demo!.id, started]);
    const steps = await q<{ step_id: string; ok: boolean; method: string; failure_class: string | null }>("select step_id, ok, method, failure_class from run_steps where run_id=$1 order by created_at", [runId]);
    note(`END run ${runId} status ${end!.status} tokens_total ${end!.tokens}; stuck ${stuckAt || "-"}`);
    note(`steps: ${steps.map((s) => `${s.step_id}:${s.ok ? "ok" : s.failure_class}:${s.method}`).join(" ")}`);
    note(`ai_usage since start: ${JSON.stringify(usage)}`);
    note(`loop_state: ${end!.loop}`);
    note(`mascot src: ${mascot || "-"}; sim tab opened: ${simOpened}; live lines seen: ${seenLines.size}`);
    check(seenLines.size > 0, "Live line updated", `${seenLines.size} distinct`);
    check(!!mascot, "Side panel showed the run and the mascot", mascot);
    check(usage.reduce((a, u) => a + u.i + u.o, 0) === 0, "Zero AI tokens", JSON.stringify(usage));
    check(banned.size === 0, "No banned word on screen", [...banned].join(" || "));
    await rig.drainFrames();
    note(`console errors (${rig.consoleErrors.length}): ${rig.consoleErrors.slice(0, 30).join(" || ")}`);
    say("INFO", `holding the window open ${HOLD_MS / 1000} s`);
    await sleep(HOLD_MS);
  } finally {
    fs.writeFileSync(path.join(OUT, "order-report.json"), JSON.stringify({ results, notes, banned: [...banned], consoleErrors: rig.consoleErrors }, null, 1));
    await rig.close().catch(() => undefined);
    await db.end();
  }
}

main().catch((e) => { say("FAIL", String(e?.stack ?? e)); process.exitCode = 1; });
