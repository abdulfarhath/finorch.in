// The live report (docs/review/live/<date>.md): one section per case with per-step timings, model calls and the
// failure reason. Plain words; never a key, a value typed into a site, or a page's personal data.

// false_done (15 Dec 2026): FINORCH said done, but its own site tab does not show the result (tab.ts).
export type Verdict = "pass" | "fail" | "false_done" | "stuck" | "blocked" | "timeout" | "error" | "not-run";

/** The tab check's result, as tab.ts gives it. */
export interface TabRow { found: boolean; url: string; ok: boolean; detail: string; wall: string | null }
/** The case's side-by-side film (video.ts). */
export interface FilmRow { how: "mp4" | "frames" | "none"; file: string | null; frames: number; detail: string }

/** The app config the run used (read from the app's own code with the app's env; never a key). */
export interface AppConfig {
  models: Record<string, string>;
  tier: string;
  qualityFirst: boolean;
  leanShots: boolean;
  freeDefault: boolean;
  /** MODEL_SMALL / MODEL_LARGE and the like, as set in the env (model names, not secrets). */
  env: Record<string, string>;
  error?: string;
}

export interface StepRow { at: number; stepId: string; ok: boolean; method: string; failure: string | null; ms: number | null; aiTurns: number | null }
export interface CallRow { at: number; purpose: string; model: string; inT: number; outT: number; ms: number }
export interface CardRow { at: number; role: string; kind: string; text: string }

export interface CaseResult {
  id: string;
  /** Prompt level 1 clear .. 4 very weak (cases.ts). */
  level: number;
  order: string;
  outcome: string;
  verdict: Verdict;
  reason: string;
  ms: number;
  runIds: string[];
  runStatus: string | null;
  steps: StepRow[];
  calls: CallRow[];
  cards: CardRow[];
  pressed: string[];
  urls: string[];
  /** FINORCH's final words. */
  answer?: string;
  tab?: TabRow | null;
  video?: FilmRow | null;
  /** The file the harness gave FINORCH through the app's own "attach file" (not through the site). */
  attached?: string;
  /** LIVE_REPEAT: 2+ for the same order sent again after the first run (a saved skill can replay it). */
  repeat?: number;
}

export interface Preflight { host: string; ok: boolean; detail: string }

export interface ReportInput {
  date: string;
  appUrl: string;
  extId: string;
  keyPresent: boolean;
  freeMode: boolean | null;
  /** The demo user's "Stop before final submit" (users.settings.stopFinal; unset = ON). */
  stopFinal?: boolean | null;
  appConfig?: AppConfig | null;
  /** The git commit the run tested (release gate: must be the commit being released). */
  commit?: string | null;
  preflight: Preflight[];
  plumbing: { what: string; ok: boolean; detail: string }[];
  cases: CaseResult[];
  ownerTodo: string[];
}

const s = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
/** One table cell: no pipes or new lines. */
export const cell = (t: string, max = 160) => t.replace(/\|/g, "/").replace(/\s+/g, " ").trim().slice(0, max);

const tokens = (c: CaseResult) => c.calls.reduce((a, x) => a + x.inT + x.outT, 0);
const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)} %` : "-");
const tabCell = (t: TabRow | null | undefined) => (!t ? "-" : !t.found ? "no tab" : `${t.ok ? "ok" : "NO"}: ${t.detail}${t.wall ? ` [wall: ${t.wall}]` : ""}`);
const videoCell = (v: FilmRow | null | undefined) => (!v?.file ? "-" : v.how === "mp4" ? v.file : `${v.file} (frames)`);

/** Totals per prompt level: cases, passes, pass rate, false-done and blocked counts. Pure. */
export function levelTotals(all: CaseResult[]): { level: number; n: number; pass: number; falseDone: number; blocked: number; rate: string }[] {
  // Pass rates count first runs only; repeats are measured in "First run vs repeat" (replayTotals).
  const cases = all.filter((c) => (c.repeat ?? 1) === 1);
  const lv = [...new Set(cases.map((c) => c.level))].sort((a, b) => a - b);
  return lv.map((level) => {
    const at = cases.filter((c) => c.level === level);
    const pass = at.filter((c) => c.verdict === "pass").length;
    return { level, n: at.length, pass, falseDone: at.filter((c) => c.verdict === "false_done").length, blocked: at.filter((c) => c.verdict === "blocked").length, rate: pct(pass, at.length) };
  });
}

export const LEVEL_NAME: Record<number, string> = { 1: "clear", 2: "average", 3: "weak", 4: "very weak" };

export function renderReport(r: ReportInput): string {
  const out: string[] = [];
  const passed = r.cases.filter((c) => c.verdict === "pass").length;
  const falseDone = r.cases.filter((c) => c.verdict === "false_done").length;
  out.push(`# Live real-site test, ${r.date}`, "");
  out.push(`Harness: \`scripts/live/run.sh\` (code in \`apps/simulator/src/live/\`). App ${r.appUrl}, extension id \`${r.extId}\`, free mode ${r.freeMode === null ? "unknown" : r.freeMode ? "ON" : "OFF"}, Anthropic key ${r.keyPresent ? "present" : "MISSING"}.`, "");
  out.push("## App config used", "");
  const cfg = r.appConfig;
  if (!cfg) out.push("Not read.", "");
  else {
    if (cfg.error) out.push(`Could not read the app's config: ${cell(cfg.error, 300)}`, "");
    out.push("| Setting | Value |", "|---|---|");
    out.push(`| Quality mode (QUALITY_FIRST) | ${cfg.qualityFirst ? "ON" : "OFF"} |`, `| Model tier (FINORCH_MODEL_TIER) | ${cfg.tier} |`, `| Lean screenshots (QUALITY_SHOTS) | ${cfg.leanShots ? "yes" : "every step"} |`);
    out.push(`| Free mode (demo user) | ${r.freeMode === null ? "unknown" : r.freeMode ? "ON" : "OFF"} (default for a new user: ${cfg.freeDefault ? "ON" : "OFF"}) |`);
    out.push(`| Stop before final submit (demo user) | ${r.stopFinal == null ? "unknown" : r.stopFinal ? "ON" : "OFF"} |`);
    for (const [k, v] of Object.entries(cfg.env)) out.push(`| ${cell(k, 60)} | ${cell(v, 80)} |`);
    out.push("", "| Step role | Model |", "|---|---|");
    for (const [role, m] of Object.entries(cfg.models)) out.push(`| ${role} | ${m === "small" ? "small (the app's default pick: ai_models row / MODEL_SMALL)" : m} |`);
    out.push("");
  }
  out.push(`**Result: ${passed} of ${r.cases.length} cases passed; ${falseDone} false done (FINORCH said done, the tab did not show it).**`, "");
  if (r.ownerTodo.length) {
    out.push("## What the owner must do", "");
    for (const t of r.ownerTodo) out.push(`- ${t}`);
    out.push("");
  }
  out.push("## Totals per prompt level", "", "| Level | Cases | Passed | Pass rate | False done | Blocked |", "|---|---|---|---|---|---|");
  for (const l of levelTotals(r.cases)) out.push(`| ${l.level} ${LEVEL_NAME[l.level] ?? ""} | ${l.n} | ${l.pass} | ${l.rate} | ${l.falseDone} | ${l.blocked} |`);
  const rep = replayTotals(r.cases);
  if (rep.length) {
    out.push("", "## First run vs repeat (LIVE_REPEAT)", "", "The same order sent again after the first run. A saved skill replays by code; model calls left are checks and repairs.", "", "| Case | Run | Verdict | Model calls | Tokens | Steps by method | Tokens by model |", "|---|---|---|---|---|---|---|");
    const kv = (o: Record<string, number>) => Object.entries(o).map(([k, v]) => `${k} ${v}`).join(", ") || "-";
    for (const x of rep) out.push(`| ${x.id} | ${x.repeat === 1 ? "first" : `repeat ${x.repeat}`} | ${x.verdict} | ${x.calls} | ${x.tokens} | ${kv(x.methods)} | ${kv(x.models)} |`);
  }
  out.push("", "## Plumbing", "", "| Check | OK | Detail |", "|---|---|---|");
  for (const p of r.plumbing) out.push(`| ${cell(p.what)} | ${p.ok ? "yes" : "NO"} | ${cell(p.detail, 300)} |`);
  out.push("", "## Site reach (from the test browser, through the container's proxy)", "", "| Host | Reached | Detail |", "|---|---|---|");
  for (const p of r.preflight) out.push(`| ${p.host} | ${p.ok ? "yes" : "NO"} | ${cell(p.detail, 200)} |`);
  out.push("", "## Cases", "", "| Case | Level | Verdict | FINORCH words | Tab check | Model calls | Tokens | Video | Time |", "|---|---|---|---|---|---|---|---|---|");
  for (const c of r.cases)
    out.push(`| ${c.id} | ${c.level} | ${c.verdict} | ${cell(c.answer ?? "", 120) || "-"} | ${cell(tabCell(c.tab), 140)} | ${c.calls.length} | ${tokens(c)} | ${cell(videoCell(c.video), 60)} | ${s(c.ms)} |`);
  for (const c of r.cases) {
    out.push("", `### ${c.id}: ${c.verdict}`, "", `Level ${c.level} (${LEVEL_NAME[c.level] ?? "?"}). Order: "${cell(c.order, 300)}"`, "", `Allowed outcome: ${c.outcome}`, "");
    out.push(`Reason: ${c.reason}`, "");
    out.push(`Runs: ${c.runIds.join(", ") || "none"}; last status ${c.runStatus ?? "-"}; time ${s(c.ms)}.`);
    if (c.tab) out.push("", `Tab check: ${tabCell(c.tab)}${c.tab.url ? ` (\`${cell(c.tab.url, 120)}\`)` : ""}`);
    if (c.video) out.push("", `Video: ${c.video.file ?? "none"} (${c.video.detail})`);
    if (c.attached) out.push("", `File: ${c.attached}.`);
    if (c.pressed.length) out.push(`Harness pressed for the owner: ${c.pressed.map((p) => `"${cell(p, 60)}"`).join(", ")}.`);
    if (c.steps.length) {
      out.push("", "| t | Step | OK | How | Failure | Step ms | AI turns |", "|---|---|---|---|---|---|---|");
      for (const st of c.steps) out.push(`| ${s(st.at)} | ${cell(st.stepId, 50)} | ${st.ok ? "yes" : "no"} | ${st.method} | ${st.failure ?? "-"} | ${st.ms ?? "-"} | ${st.aiTurns ?? "-"} |`);
    }
    if (c.calls.length) {
      const tin = c.calls.reduce((a, x) => a + x.inT, 0);
      const tout = c.calls.reduce((a, x) => a + x.outT, 0);
      out.push("", `Model calls: ${c.calls.length} (${tin} in / ${tout} out tokens).`, "", "| t | Purpose | Model | In | Out | ms |", "|---|---|---|---|---|---|");
      for (const m of c.calls) out.push(`| ${s(m.at)} | ${m.purpose} | ${m.model} | ${m.inT} | ${m.outT} | ${m.ms} |`);
    }
    if (c.cards.length) {
      out.push("", "| t | Chat | Card | Words |", "|---|---|---|---|");
      for (const k of c.cards) out.push(`| ${s(k.at)} | ${k.role} | ${k.kind} | ${cell(k.text, 220)} |`);
    }
    if (c.urls.length) out.push("", `Pages seen: ${c.urls.slice(0, 12).map((u) => `\`${cell(u, 100)}\``).join(", ")}`);
  }
  out.push("");
  return out.join("\n");
}

/** Tokens and steps of a case's first run against its repeats (LIVE_REPEAT), by the method each step used. Pure. */
export function replayTotals(cases: CaseResult[]): { id: string; repeat: number; verdict: Verdict; tokens: number; calls: number; methods: Record<string, number>; models: Record<string, number> }[] {
  const base = (id: string) => id.replace(/-r\d+$/, "");
  const withRepeats = new Set(cases.filter((c) => (c.repeat ?? 1) > 1).map((c) => base(c.id)));
  return cases.filter((c) => withRepeats.has(base(c.id))).map((c) => {
    const methods: Record<string, number> = {};
    for (const st of c.steps) methods[st.method] = (methods[st.method] ?? 0) + 1;
    const models: Record<string, number> = {};
    for (const k of c.calls) models[k.model] = (models[k.model] ?? 0) + k.inT + k.outT;
    return { id: c.id, repeat: c.repeat ?? 1, verdict: c.verdict, tokens: tokens(c), calls: c.calls.length, methods, models };
  });
}

/** report.json: the report input plus the per-level totals and the false-done count (RegExps as strings). */
export function reportJson(r: ReportInput): string {
  const summary = {
    cases: r.cases.length,
    passed: r.cases.filter((c) => c.verdict === "pass").length,
    falseDone: r.cases.filter((c) => c.verdict === "false_done").length,
    blocked: r.cases.filter((c) => c.verdict === "blocked").length,
    levels: levelTotals(r.cases),
    replay: replayTotals(r.cases),
  };
  return JSON.stringify({ summary, ...r }, (_k, v) => (v instanceof RegExp ? String(v) : v), 1);
}

/** A stored chat card (`messages.card`, template `{t, v, data}`) as its kind and plain words. */
export function cardWords(card: unknown): { kind: string; text: string } {
  const c = (card ?? {}) as { t?: unknown; card?: unknown; text?: unknown; data?: Record<string, unknown> };
  const kind = String(c.t ?? c.card ?? "?");
  const d = c.data ?? {};
  const parts: string[] = [];
  for (const k of ["markdown", "message", "title", "summary", "answer", "text", "question", "domain", "reason"]) if (typeof d[k] === "string") parts.push(d[k] as string);
  if (typeof d.code === "string") parts.unshift(`[${d.code}]`);
  if (!parts.length && typeof c.text === "string") parts.push(c.text);
  if (!parts.length) parts.push(JSON.stringify(d).slice(0, 300));
  return { kind, text: parts.join(" ") };
}

/** The run's answer: the words of the last assistant card that is not a site rule question or a wait card. */
export function finalAnswer(cards: { role: string; kind: string; text: string }[]): string {
  return cards.filter((k) => k.role === "assistant" && k.kind !== "rule_confirm" && k.kind !== "your_turn").at(-1)?.text ?? "";
}
