/**
 * Q7: the quality scorecard. Runs the owner's flows on the simulator worlds, several times each, and counts what the
 * owner cares about: did it work (success), how often did it ask the user (asks), did it act on the wrong thing
 * (wrong) and how long it took (ms, wall clock of the bench). No paid model: the model is the scripted transport.
 *
 * Cases: whatsapp (a message), form (the /lite portal flow, learned), slow page (the message box draws late), changed
 * page (the search box was renamed after learning: replay must repair), moved button (Send moved in the page after
 * learning). `profile` applies a page-reading profile (fixtures/page-reading.json) to the explorer's answers.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { SIM } from "../../../../simulator/src/pages";
import { MODEL_IDS } from "@/lib/ai/models";
import profiles from "./fixtures/page-reading.json";
import { lastRun, runSkill, savedSubagent, waOrder, approveSend } from "./flows";
import { world, type World, type WorldOptions } from "./world";

export type CaseName = "whatsapp" | "form" | "slow-page" | "changed-page" | "moved-button";
export const CASES: readonly CaseName[] = ["whatsapp", "form", "slow-page", "changed-page", "moved-button"];

export interface RunMetrics {
  ok: boolean; asks: number; wrong: number; ms: number; modelCalls: number;
  /** D-fastA: the run ended Done while the case's result is not there (false Done). */
  falseDone?: number;
  /** D-fastA: page-loop calls (page reads, step / final checks, plans, the text-to-type lookups), their tokens (chars / 4 plus image tokens, in and out), screenshots sent to a model, and acts done. */
  stepCalls?: number; tokensIn?: number; tokensOut?: number; images?: number; acts?: number;
}
export interface CaseRow extends RunMetrics { name: CaseName; runs: number; success: number; ms: number }

const WA = "message chinnu saying hi on whatsapp";
const TARGET = "chinnu";
const FORM_VALUES = {
  "session.username": { value: SIM.username, label: "Username" },
  "session.legal_name": { value: "Fakecorp Testing", label: "Legal name of the business" },
  "session.pan": { value: "ABCPE1234F", label: "PAN" },
  "session.state": { value: "Karnataka", label: "State" },
  "session.address_line": { value: "1 Test Street", label: "Building and street" },
  "session.city": { value: "Testcity", label: "City" },
  "session.pin": { value: "560001", label: "PIN code" },
  "session.email": { value: "owner@bench.test", label: "Email address" },
  "session.mobile": { value: "9876543210", label: "Mobile number" },
};

/** Cards that ask the user for something the run could not do alone (the gates of the form flow are counted too: they are asks). */
const ASK_CARDS = new Set(["your_turn", "missing_data", "error", "rule_confirm"]);

export async function asksOf(w: World): Promise<number> {
  const chats = await w.chats();
  let n = 0;
  for (const c of chats) n += (await w.chatMessages(c.id)).filter((m) => m.role === "assistant" && ASK_CARDS.has(m.card.t)).length;
  return n;
}

/** Acts on the wrong thing: text typed or sent in a chat that is not the target, Send pressed on an empty box, a chat opened that is not the target, a check that said no. */
export function wrongOf(w: World, target: string | null): number {
  let n = 0;
  for (const e of w.browser.events) {
    if (e.kind === "send_empty") n++;
    else if (target && (e.kind === "typed" || e.kind === "sent") && e.data.contact && String(e.data.contact) !== target) n++;
    else if (target && e.kind === "opened" && String(e.data.contact) !== target) n++;
  }
  n += w.model.byTool("effect_check").filter((r) => (r.answer as { happened?: string } | undefined)?.happened === "no").length;
  return n;
}

/** The page-reading profile of a model: every Nth page-reading answer of that model is a wrong target. */
export function applyProfile(w: World, model: "sonnet" | "opus", every = (profiles[model] as { fumbleEvery: number }).fumbleEvery): void {
  const base = w.model.policy("explore_act");
  if (!every || !base) return;
  let n = 0;
  w.model.use({ explore_act: (req) => (req.model === MODEL_IDS[model] && ++n % every === 0 ? { op: "CLICK", target_id: 99999, reason: "(recorded wrong pick)" } : base(req)) });
}

const sentOk = (w: World, times: number) => w.sent().filter((s) => s.contact === TARGET && s.text === "hi").length === times;

async function liteLearn(w: World): Promise<boolean> {
  await w.human.say("register my business on the portal");
  const pw = [...(await w.human.cards())].reverse().find((c) => c.t === "missing_data" && JSON.stringify(c.data).includes("password"));
  if (pw) await w.human.answer({ [(pw.data.items as { key: string }[])[0]!.key]: SIM.password }, { keep: true });
  await w.human.typeInPage("#f_captcha", SIM.captcha);
  await w.human.pressInPage('button[type="submit"]');
  await w.human.pressContinue();
  const run = (await lastRun(w))!;
  if (run.status === "ready_to_submit") {
    await w.human.tick('input[name="confirm"]');
    await w.human.pressInPage('button[type="submit"]');
    await w.human.action({ type: "field_review_confirm", runId: run.id });
  }
  return /\/lite\/result$/.test(w.ext.tab!.url) && (await lastRun(w))!.status === "done";
}

const CASE_WORLD: Record<CaseName, WorldOptions> = {
  "whatsapp": {}, "form": { values: FORM_VALUES }, "slow-page": { wa: { slowOpenMs: 25 } }, "changed-page": {}, "moved-button": {},
};

/** D-fastA: the tools of the page loop (what one learning step costs), as the scripted model names them. */
export const STEP_TOOLS = new Set(["explore_act", "effect_check", "task_plan", "order_values", "replay_confirm"]);

/** D-fastA: what the page loop of a finished world cost, and whether its last run ended Done without the result. */
export async function stepCost(w: World, ok: boolean): Promise<Required<Pick<RunMetrics, "falseDone" | "stepCalls" | "tokensIn" | "tokensOut" | "images" | "acts">>> {
  const loop = w.model.log.filter((r) => STEP_TOOLS.has(r.tool));
  const run = await lastRun(w);
  return {
    falseDone: run?.status === "done" && !ok ? 1 : 0,
    stepCalls: loop.length,
    tokensIn: loop.reduce((n, r) => n + Math.ceil(r.text.length / 4) + r.imageTokens, 0),
    tokensOut: loop.reduce((n, r) => n + Math.ceil(JSON.stringify(r.answer ?? {}).length / 4), 0),
    images: loop.reduce((n, r) => n + r.images, 0),
    acts: w.ext.acts.filter((a) => a.reply === "ok").length,
  };
}

/** One run of a case in a fresh world. */
export async function runCase(name: CaseName, o: { model?: "sonnet" | "opus"; fumbleEvery?: number } = {}): Promise<RunMetrics> {
  const w = await world(CASE_WORLD[name]);
  const t0 = performance.now();
  let ok = false;
  try {
    if (o.model) applyProfile(w, o.model, o.fumbleEvery);
    if (name === "form") ok = await liteLearn(w);
    else if (name === "whatsapp" || name === "slow-page") { await waOrder(w, WA); ok = sentOk(w, 1); }
    else {
      await waOrder(w, WA, { save: "message a contact" });
      const sub = await savedSubagent(w);
      if (name === "changed-page") (w.wa.opts as { searchLabel: string }).searchLabel = "Search or start a new chat";
      else (w.wa.opts as { sendMoved: boolean }).sendMoved = true;
      await runSkill(w, sub.id, WA);
      await approveSend(w);
      ok = sentOk(w, 2);
    }
    await w.idle();
    return { ok, asks: await asksOf(w), wrong: wrongOf(w, name === "form" ? null : TARGET), ms: Math.round(performance.now() - t0), modelCalls: w.model.log.length, ...(await stepCost(w, ok)) };
  } finally {
    await w.close();
  }
}

/** `runs` runs of every case: one row per case (success count, summed asks / wrong, mean ms). */
export async function scorecard(runs = 3, o: { model?: "sonnet" | "opus"; fumbleEvery?: number; cases?: readonly CaseName[] } = {}): Promise<CaseRow[]> {
  const rows: CaseRow[] = [];
  for (const name of o.cases ?? (process.env.SCORECARD_CASES ? (process.env.SCORECARD_CASES.split(",") as CaseName[]) : CASES)) {
    const all: RunMetrics[] = [];
    for (let i = 0; i < runs; i++) all.push(await runCase(name, o));
    const sum = (f: (r: RunMetrics) => number) => all.reduce((n, r) => n + f(r), 0);
    rows.push({ name, runs, success: sum((r) => (r.ok ? 1 : 0)), ok: all.every((r) => r.ok), asks: sum((r) => r.asks), wrong: sum((r) => r.wrong), ms: Math.round(sum((r) => r.ms) / runs), modelCalls: Math.round(sum((r) => r.modelCalls) / runs) });
  }
  return rows;
}

export function table(rows: readonly CaseRow[]): string {
  const head = "| case | success | asks the user | wrong acts | mean ms | model calls / run |\n|---|---|---|---|---|---|";
  return [head, ...rows.map((r) => `| ${r.name} | ${r.success}/${r.runs} | ${r.asks} | ${r.wrong} | ${r.ms} | ${r.modelCalls} |`)].join("\n");
}

export function writeReport(file: string, sections: { title: string; rows: readonly CaseRow[]; note?: string }[]): void {
  const path = resolve(process.cwd(), "../../docs/review", file);
  mkdirSync(dirname(path), { recursive: true });
  const body = sections.map((s) => `## ${s.title}\n\n${s.note ? `${s.note}\n\n` : ""}${table(s.rows)}\n`).join("\n");
  writeFileSync(path, `<!-- generated by apps/web/src/bench/scenarios/quality.bench.ts (Q7 scorecard); the model is the scripted bench transport, no paid call -->\n# Quality scorecard\n\nEach case runs 3 times in a fresh simulator world. asks = cards that ask the user (your turn, missing value, error, site rule; the form flow's login and captcha gates are counted). wrong = typed / sent / opened on a chat that is not the target, Send on an empty box, a check that said no. ms = mean wall clock of the bench run.\n\n${body}`);
}
