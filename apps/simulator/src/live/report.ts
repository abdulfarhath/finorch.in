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
  /** D-fastA: "one" (one page-reading call per learning step) or "checked" (a step check per step); absent in older reports. */
  stepCalls?: string;
  /** D-research1: the web-research step before a learning run (FINORCH_RESEARCH); absent in older reports. */
  research?: boolean;
  /** MODEL_SMALL / MODEL_LARGE and the like, as set in the env (model names, not secrets). */
  env: Record<string, string>;
  error?: string;
}

export interface StepRow { at: number; stepId: string; ok: boolean; method: string; failure: string | null; ms: number | null; aiTurns: number | null }
/** D-research1: the web-research note of a case's learning run (runs.loop_state training.research), value-free. */
export interface ResearchRow { ran: boolean; status: string; reason?: string; lines: number; sources: number }
/** `cacheR` / `cacheW`: prompt-cache read and write tokens (ai_usage.cache_read_t / cache_write_t); `inT` is uncached input only. */
export interface CallRow { at: number; purpose: string; model: string; inT: number; outT: number; ms: number; cacheR?: number; cacheW?: number }

/**
 * US$ per 1M tokens, Anthropic list prices (claude-api skill model table, 3 Nov 2026; cache write = 5-minute cache, 1.25x input).
 * Keyed by model family; a model of another provider or family has no price and its calls count as unpriced.
 */
export const PRICE_PER_MTOK: Record<string, { in: number; write: number; read: number; out: number }> = {
  opus: { in: 4, write: 5, read: 0.2, out: 20 },
  sonnet: { in: 2, write: 2.5, read: 0.1, out: 10 },
  haiku: { in: 0.1, write: 0.125, read: 0.01, out: 0.5 },
};
/** Estimated US$ of one model call from its token counts; null when the model has no list price here. Pure. */
export function callUsd(c: CallRow): number | null {
  const fam = Object.keys(PRICE_PER_MTOK).find((f) => c.model.toLowerCase().includes(f));
  if (!fam) return null;
  const p = PRICE_PER_MTOK[fam]!;
  return (c.inT * p.in + (c.cacheW ?? 0) * p.write + (c.cacheR ?? 0) * p.read + c.outT * p.out) / 1e6;
}
/** A case's estimated US$ (priced calls only) and how many calls had no price. Pure. */
export function caseUsd(c: Pick<CaseResult, "calls">): { usd: number; unpriced: number } {
  let usd = 0;
  let unpriced = 0;
  for (const k of c.calls) {
    const v = callUsd(k);
    if (v === null) unpriced++;
    else usd += v;
  }
  return { usd, unpriced };
}
const usd = (n: number) => `$${n.toFixed(n < 1 ? 4 : 2)}`;
/** First-run cost by level and in all (estimates from list prices). Pure. */
export function costTotals(cases: CaseResult[]): { level: number | "all"; n: number; usd: number; mean: number; unpriced: number }[] {
  const first = cases.filter((c) => (c.repeat ?? 1) === 1);
  const row = (level: number | "all", g: CaseResult[]) => {
    const t = g.map(caseUsd);
    const sum = t.reduce((a, x) => a + x.usd, 0);
    return { level, n: g.length, usd: sum, mean: g.length ? sum / g.length : 0, unpriced: t.reduce((a, x) => a + x.unpriced, 0) };
  };
  const levels = [...new Set(first.map((c) => c.level))].sort((a, b) => a - b);
  return [...levels.map((l) => row(l, first.filter((c) => c.level === l))), row("all", first)];
}
/** `asks`: a card that puts a question to the owner with answers to tap (reply chips or ask_choice options); the chips' words are never read. */
export interface CardRow { at: number; role: string; kind: string; text: string; shows?: string; asks?: boolean }

export interface CaseResult {
  id: string;
  /** Prompt level 1 clear .. 4 very weak (cases.ts). */
  level: number;
  /** D-fair1: a held-out case (cases.ts HELD_OUT_CASES): counted apart (heldOutTotals), never in the tuned totals. */
  heldOut?: boolean;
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
  /** Runs the harness stopped through the app's run page (left open by an earlier case, or this case's own at its end). */
  cleanup?: string[];
  /** D-research1: the web research of the case's first learning run (null: no learning run or an older app). */
  research?: ResearchRow | null;
  /** D-dialog1: harness notes for the case (a site's box nobody answered in 15 s, dismissed by the harness). */
  errors?: string[];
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
  /** The workflow's tier input (LIVE_TIER): "" = the shipped default, "fast"; unset = a local run. appConfig has the effective one. */
  requestedTier?: string;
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

/** First runs only (pass rates never count a repeat: replayTotals measures those). */
const firstRuns = (all: CaseResult[]) => all.filter((c) => (c.repeat ?? 1) === 1);
/** The tuned cases: every case but the held-out ones (D-fair1). */
export const tunedOnly = (all: CaseResult[]) => all.filter((c) => !c.heldOut);

/** Totals per prompt level of the TUNED cases (held-out cases never count here): cases, passes, pass rate, false-done and blocked. Pure. */
export function levelTotals(all: CaseResult[]): { level: number; n: number; pass: number; falseDone: number; blocked: number; rate: string }[] {
  const cases = firstRuns(tunedOnly(all));
  const lv = [...new Set(cases.map((c) => c.level))].sort((a, b) => a - b);
  return lv.map((level) => {
    const at = cases.filter((c) => c.level === level);
    const pass = at.filter((c) => c.verdict === "pass").length;
    return { level, n: at.length, pass, falseDone: at.filter((c) => c.verdict === "false_done").length, blocked: at.filter((c) => c.verdict === "blocked").length, rate: pct(pass, at.length) };
  });
}

/** A run's stored research note as a report row, or null. A request went out ("ran") unless it was skipped. Pure. */
export function researchRow(note: unknown): ResearchRow | null {
  const n = note as { status?: unknown; reason?: unknown; steps?: unknown; sources?: unknown } | null;
  if (!n || typeof n !== "object" || typeof n.status !== "string") return null;
  const row: ResearchRow = { ran: n.status !== "skipped", status: n.status, lines: Array.isArray(n.steps) ? n.steps.length : 0, sources: Array.isArray(n.sources) ? n.sources.length : 0 };
  if (typeof n.reason === "string") row.reason = n.reason;
  return row;
}

/**
 * D-research1: pass rate and mean steps per task, cases whose learning run got web notes ("with": status ok) against the rest
 * ("without"). First runs only, as levelTotals. Steps = the run_steps rows of the case. Pure.
 */
export function researchTotals(all: CaseResult[]): { group: "with" | "without"; n: number; pass: number; rate: string; meanSteps: string }[] {
  const cases = all.filter((c) => (c.repeat ?? 1) === 1);
  return (["with", "without"] as const).map((group) => {
    const at = cases.filter((c) => (c.research?.status === "ok") === (group === "with"));
    const pass = at.filter((c) => c.verdict === "pass").length;
    const steps = at.reduce((a, c) => a + c.steps.length, 0);
    return { group, n: at.length, pass, rate: pct(pass, at.length), meanSteps: at.length ? (steps / at.length).toFixed(1) : "-" };
  });
}
const researchCell = (r: ResearchRow | null | undefined) => (!r ? "-" : `${r.status}${r.reason ? ` (${r.reason})` : ""}, ${r.lines} plan line(s), ${r.sources} source(s)`);

export const LEVEL_NAME: Record<number, string> = { 1: "clear", 2: "average", 3: "weak", 4: "very weak" };

/** Pass counts of a group of cases: all, and without the ones a site or the AI account blocked. */
export interface HeldRow { n: number; pass: number; falseDone: number; blocked: number; rate: string; rateNoBlocks: string }
const heldRow = (cs: CaseResult[]): HeldRow => {
  const pass = cs.filter((c) => c.verdict === "pass").length;
  const blocked = cs.filter((c) => c.verdict === "blocked").length;
  return { n: cs.length, pass, falseDone: cs.filter((c) => c.verdict === "false_done").length, blocked, rate: pct(pass, cs.length), rateNoBlocks: pct(pass, cs.length - blocked) };
};

/**
 * D-fair1 (owner, 16 Dec 2026): the held-out set's totals, apart from the tuned ones: count, passes, blocked, pass rate and pass
 * rate without blocks, overall and per level. First runs only. `n` 0: no held-out case ran. Pure.
 */
export function heldOutTotals(all: CaseResult[]): HeldRow & { levels: (HeldRow & { level: number })[] } {
  const cases = firstRuns(all).filter((c) => c.heldOut);
  const lv = [...new Set(cases.map((c) => c.level))].sort((a, b) => a - b);
  return { ...heldRow(cases), levels: lv.map((level) => ({ level, ...heldRow(cases.filter((c) => c.level === level)) })) };
}

export function renderReport(r: ReportInput): string {
  const out: string[] = [];
  const tuned = tunedOnly(r.cases);
  const passed = tuned.filter((c) => c.verdict === "pass").length;
  const falseDone = tuned.filter((c) => c.verdict === "false_done").length;
  const held = heldOutTotals(r.cases);
  out.push(`# Live real-site test, ${r.date}`, "");
  out.push(`Harness: \`scripts/live/run.sh\` (code in \`apps/simulator/src/live/\`). App ${r.appUrl}, extension id \`${r.extId}\`, free mode ${r.freeMode === null ? "unknown" : r.freeMode ? "ON" : "OFF"}, Anthropic key ${r.keyPresent ? "present" : "MISSING"}.`, "");
  out.push("## App config used", "");
  const cfg = r.appConfig;
  if (!cfg) out.push("Not read.", "");
  else {
    if (cfg.error) out.push(`Could not read the app's config: ${cell(cfg.error, 300)}`, "");
    out.push("| Setting | Value |", "|---|---|");
    if (r.requestedTier !== undefined) out.push(`| Tier asked by the workflow (tier input) | ${r.requestedTier || "shipped default"} |`);
    out.push(`| Quality mode (QUALITY_FIRST) | ${cfg.qualityFirst ? "ON" : "OFF"} |`, `| Model tier (FINORCH_MODEL_TIER) | ${cfg.tier} |`, `| Lean screenshots (QUALITY_SHOTS) | ${cfg.leanShots ? "yes" : "every step"} |`);
    out.push(`| Free mode (demo user) | ${r.freeMode === null ? "unknown" : r.freeMode ? "ON" : "OFF"} (default for a new user: ${cfg.freeDefault ? "ON" : "OFF"}) |`);
    if (cfg.research !== undefined) out.push(`| Web research before a learning run (FINORCH_RESEARCH) | ${cfg.research ? "ON" : "OFF"} |`);
    out.push(`| Stop before final submit (demo user) | ${r.stopFinal == null ? "unknown" : r.stopFinal ? "ON" : "OFF"} |`);
    for (const [k, v] of Object.entries(cfg.env)) out.push(`| ${cell(k, 60)} | ${cell(v, 80)} |`);
    out.push("", "| Step role | Model |", "|---|---|");
    for (const [role, m] of Object.entries(cfg.models)) out.push(`| ${role} | ${m === "small" ? "small (the app's default pick: ai_models row / MODEL_SMALL)" : m} |`);
    out.push("");
  }
  out.push(`**Result: ${passed} of ${tuned.length} tuned cases passed; ${falseDone} false done (FINORCH said done, the tab did not show it).**`, "");
  out.push(held.n
    ? `**Held-out sites (fair test): ${held.pass} of ${held.n} passed (${held.rate}; ${held.rateNoBlocks} without the ${held.blocked} blocked).**`
    : "**Held-out sites (fair test): not run in this run** (pick them with `heldout` or `heldout:N`).", "");
  if (r.ownerTodo.length) {
    out.push("## What the owner must do", "");
    for (const t of r.ownerTodo) out.push(`- ${t}`);
    out.push("");
  }
  out.push("## Totals per prompt level", "", "| Level | Cases | Passed | Pass rate | False done | Blocked |", "|---|---|---|---|---|---|");
  for (const l of levelTotals(r.cases)) out.push(`| ${l.level} ${LEVEL_NAME[l.level] ?? ""} | ${l.n} | ${l.pass} | ${l.rate} | ${l.falseDone} | ${l.blocked} |`);
  out.push("", "## Held-out sites (fair test)", "", "Sites no fix is ever tuned on (D-fair1). Counted apart: never in the totals above.", "");
  if (!held.n) out.push("Not run in this run.");
  else {
    out.push("| Level | Cases | Passed | Pass rate | Blocked | Pass rate without blocks | False done |", "|---|---|---|---|---|---|---|");
    for (const l of held.levels) out.push(`| ${l.level} ${LEVEL_NAME[l.level] ?? ""} | ${l.n} | ${l.pass} | ${l.rate} | ${l.blocked} | ${l.rateNoBlocks} | ${l.falseDone} |`);
    out.push(`| All | ${held.n} | ${held.pass} | ${held.rate} | ${held.blocked} | ${held.rateNoBlocks} | ${held.falseDone} |`);
  }
  out.push("", "## With vs without web research (D-research1)", "", "First runs only. \"With\": the learning run got web notes; \"without\": research off, skipped, found nothing or failed. Steps: the case's run steps.", "", "| Group | Cases | Passed | Pass rate | Mean steps per task |", "|---|---|---|---|---|");
  for (const g of researchTotals(r.cases)) out.push(`| ${g.group} research | ${g.n} | ${g.pass} | ${g.rate} | ${g.meanSteps} |`);
  out.push("", "## AI cost (estimate)", "", "First runs only. Token counts from ai_usage priced at Anthropic list prices (US$ per 1M tokens: Opus in 4 / cache write 5 / cache read 0.20 / out 20). An estimate, not a bill.", "", "| Level | Cases | Est. cost | Mean per task | Unpriced calls |", "|---|---|---|---|---|");
  for (const g of costTotals(r.cases)) out.push(`| ${g.level === "all" ? "All" : `${g.level} ${LEVEL_NAME[g.level] ?? ""}`} | ${g.n} | ${usd(g.usd)} | ${usd(g.mean)} | ${g.unpriced} |`);
  const rep = replayTotals(r.cases);
  if (rep.length) {
    out.push("", "## First run vs repeat (LIVE_REPEAT)", "", "The same order sent again after the first run. A saved skill replays by code; model calls left are checks and repairs.", "", "| Case | Run | Verdict | Model calls | Tokens | Cache read / write | Est. cost | Steps by method | Tokens by model |", "|---|---|---|---|---|---|---|---|---|");
    const kv = (o: Record<string, number>) => Object.entries(o).map(([k, v]) => `${k} ${v}`).join(", ") || "-";
    for (const x of rep) out.push(`| ${x.id} | ${x.repeat === 1 ? "first" : `repeat ${x.repeat}`} | ${x.verdict} | ${x.calls} | ${x.tokens} | ${x.cacheR} / ${x.cacheW} | ${usd(x.usd)} | ${kv(x.methods)} | ${kv(x.models)} |`);
  }
  out.push("", "## Plumbing", "", "| Check | OK | Detail |", "|---|---|---|");
  for (const p of r.plumbing) out.push(`| ${cell(p.what)} | ${p.ok ? "yes" : "NO"} | ${cell(p.detail, 300)} |`);
  out.push("", "## Site reach (from the test browser, through the container's proxy)", "", "| Host | Reached | Detail |", "|---|---|---|");
  for (const p of r.preflight) out.push(`| ${p.host} | ${p.ok ? "yes" : "NO"} | ${cell(p.detail, 200)} |`);
  out.push("", "## Cases", "", "| Case | Level | Verdict | FINORCH words | Tab check | Model calls | Tokens | Video | Time |", "|---|---|---|---|---|---|---|---|---|");
  for (const c of r.cases)
    out.push(`| ${c.id} | ${c.level}${c.heldOut ? " held out" : ""} | ${c.verdict} | ${cell(c.answer ?? "", 120) || "-"} | ${cell(tabCell(c.tab), 140)} | ${c.calls.length} | ${tokens(c)} | ${cell(videoCell(c.video), 60)} | ${s(c.ms)} |`);
  for (const c of r.cases) {
    out.push("", `### ${c.id}: ${c.verdict}`, "", `Level ${c.level} (${LEVEL_NAME[c.level] ?? "?"})${c.heldOut ? ", held-out site" : ""}. Order: "${cell(c.order, 300)}"`, "", `Allowed outcome: ${c.outcome}`, "");
    out.push(`Reason: ${c.reason}`, "");
    out.push(`Runs: ${c.runIds.join(", ") || "none"}; last status ${c.runStatus ?? "-"}; ${c.steps.length} step(s); time ${s(c.ms)}.`);
    if (c.research !== undefined) out.push("", `Web research: ${researchCell(c.research)}.`);
    if (c.tab) out.push("", `Tab check: ${tabCell(c.tab)}${c.tab.url ? ` (\`${cell(c.tab.url, 120)}\`)` : ""}`);
    if (c.video) out.push("", `Video: ${c.video.file ?? "none"} (${c.video.detail})`);
    if (c.attached) out.push("", `File: ${c.attached}.`);
    if (c.cleanup?.length) out.push("", `Clean-up (the app's run page, as a user stops a run): ${c.cleanup.map((n) => cell(n, 160)).join("; ")}.`);
    if (c.errors?.length) out.push("", `Harness errors: ${c.errors.map((n) => cell(n, 200)).join("; ")}.`);
    if (c.pressed.length) out.push(`Harness pressed for the owner: ${c.pressed.map((p) => `"${cell(p, 60)}"`).join(", ")}.`);
    if (c.steps.length) {
      out.push("", "| t | Step | OK | How | Failure | Step ms | AI turns |", "|---|---|---|---|---|---|---|");
      for (const st of c.steps) out.push(`| ${s(st.at)} | ${cell(st.stepId, 50)} | ${st.ok ? "yes" : "no"} | ${st.method} | ${st.failure ?? "-"} | ${st.ms ?? "-"} | ${st.aiTurns ?? "-"} |`);
    }
    if (c.calls.length) {
      const tin = c.calls.reduce((a, x) => a + x.inT, 0);
      const tout = c.calls.reduce((a, x) => a + x.outT, 0);
      out.push("", `Model calls: ${c.calls.length} (${tin} in / ${tout} out tokens, est. ${usd(caseUsd(c).usd)}).`, "", "| t | Purpose | Model | In | Cache read | Cache write | Out | ms |", "|---|---|---|---|---|---|---|---|");
      for (const m of c.calls) out.push(`| ${s(m.at)} | ${m.purpose} | ${m.model} | ${m.inT} | ${m.cacheR ?? 0} | ${m.cacheW ?? 0} | ${m.outT} | ${m.ms} |`);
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
export function replayTotals(cases: CaseResult[]): { id: string; repeat: number; verdict: Verdict; tokens: number; calls: number; cacheR: number; cacheW: number; usd: number; methods: Record<string, number>; models: Record<string, number> }[] {
  const base = (id: string) => id.replace(/-r\d+$/, "");
  const withRepeats = new Set(cases.filter((c) => (c.repeat ?? 1) > 1).map((c) => base(c.id)));
  return cases.filter((c) => withRepeats.has(base(c.id))).map((c) => {
    const methods: Record<string, number> = {};
    for (const st of c.steps) methods[st.method] = (methods[st.method] ?? 0) + 1;
    const models: Record<string, number> = {};
    for (const k of c.calls) models[k.model] = (models[k.model] ?? 0) + k.inT + k.outT;
    const cacheR = c.calls.reduce((a, k) => a + (k.cacheR ?? 0), 0);
    const cacheW = c.calls.reduce((a, k) => a + (k.cacheW ?? 0), 0);
    return { id: c.id, repeat: c.repeat ?? 1, verdict: c.verdict, tokens: tokens(c), calls: c.calls.length, cacheR, cacheW, usd: caseUsd(c).usd, methods, models };
  });
}

/**
 * report.json: the report input plus the per-level totals and the false-done count (RegExps as strings). The totals are the
 * TUNED cases' (the release gate reads `levels`); the held-out set has its own `heldOut` totals (D-fair1).
 */
export function reportJson(r: ReportInput): string {
  const tuned = tunedOnly(r.cases);
  const summary = {
    cases: tuned.length,
    passed: tuned.filter((c) => c.verdict === "pass").length,
    falseDone: tuned.filter((c) => c.verdict === "false_done").length,
    blocked: tuned.filter((c) => c.verdict === "blocked").length,
    levels: levelTotals(r.cases),
    heldOut: heldOutTotals(r.cases),
    replay: replayTotals(r.cases),
    research: researchTotals(r.cases),
    cost: costTotals(r.cases),
  };
  return JSON.stringify({ summary, ...r }, (_k, v) => (v instanceof RegExp ? String(v) : v), 1);
}

/** Plain words of a value (string, number) or "" (never JSON). */
const plainOf = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

/**
 * A stored chat card (`messages.card`, template `{t, v, data}`) as its kind and plain words. Never the card's raw JSON:
 * a card with no words of its own reads as "(<kind> card)". `shows`: the values a read put on the card for the owner
 * (`data.extract.answer`, "label: value"), so "tell me the number" can be judged on the number the card shows.
 * `runId`: the run the card is about (`data.runId`), so a case reads only its own runs' cards.
 */
export function cardWords(card: unknown): { kind: string; text: string; shows?: string; runId?: string; asks?: boolean } {
  const c = (card ?? {}) as { t?: unknown; card?: unknown; text?: unknown; data?: Record<string, unknown> };
  const d = (c.data && typeof c.data === "object" ? c.data : {}) as Record<string, unknown>;
  // Panel spec 3 + 4: the approval and draft cards read as their own kinds. Their words are the header, the facts and the
  // state; a draft's To, subject and body (values the run typed) are never put in the report (gateCardOf reads them in memory).
  const gc = gateCardOf(card);
  if (gc) {
    const words = gc.kind === "approval"
      ? [gc.head ?? "", ...(gc.facts ?? []), gc.act ? `[button: ${gc.act}]` : "[no approve button: the user's step]", `(${gc.state})`]
      : [plainOf(d.markdown) || `Message on ${gc.app ?? "?"}`, `(draft card, ${gc.state})`];
    return { kind: gc.kind, text: words.filter(Boolean).join(" "), ...(gc.runId ? { runId: gc.runId } : {}) };
  }
  // Panel feature 2: the one question after a 👎 is FINORCH's feedback ask, never an answer or a question back about the order.
  const kind = d.feedbackAsk ? "feedback_ask" : String(c.t ?? c.card ?? "?");
  const facts = (d.facts && typeof d.facts === "object" ? d.facts : {}) as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof d.code === "string") parts.push(`[${d.code}]`);
  // your_turn: the gate's kind first ("[PAYMENT] ..."), then what the owner is asked to do.
  if (kind === "your_turn" && typeof d.kind === "string") parts.push(`[${d.kind}]`);
  for (const k of ["markdown", "message", "title", "summary", "answer", "text", "question", "domain", "reason"]) { const w = plainOf(d[k]); if (w) parts.push(w); }
  if (Array.isArray(d.instructions)) parts.push(...d.instructions.map(plainOf).filter(Boolean));
  const needs = d.needsInput as { label?: unknown } | undefined;
  if (plainOf(needs?.label)) parts.push(plainOf(needs?.label));
  // missing_data: each question with its choices ("Where should I do this? (Google — www.google.com / Wikipedia — ...)").
  if (Array.isArray(d.items)) for (const it of d.items as { label?: unknown; choices?: unknown }[]) {
    const label = plainOf(it?.label);
    const choices = Array.isArray(it?.choices) ? it.choices.map(plainOf).filter(Boolean) : [];
    if (label) parts.push(choices.length ? `${label} (${choices.join(" / ")})` : label);
  }
  // run_progress / result: the run's own title and status words from the server facts.
  if (!parts.length) for (const k of ["title", "status"]) { const w = plainOf(facts[k]); if (w) parts.push(w); }
  const ex = d.extract as { answer?: unknown } | undefined;
  const values = Array.isArray(ex?.answer)
    ? (ex.answer as { label?: unknown; value?: unknown }[]).map((a) => [plainOf(a?.label), plainOf(a?.value)]).filter(([, v]) => v).map(([l, v]) => (l ? `${l}: ${v}` : v)).join("; ")
    : "";
  if (values) parts.push(values);
  if (!parts.length && typeof c.text === "string" && c.text.trim()) parts.push(c.text.trim());
  if (!parts.length) parts.push(`(${kind} card)`);
  const runId = typeof d.runId === "string" ? d.runId : undefined;
  // Panel feature 1: reply chips (or ask_choice options) mark a question with answers to tap; their words are not read.
  const asks = (Array.isArray(d.chips) && d.chips.length > 0) || (Array.isArray(d.buttons) && d.buttons.length > 0 && (d.buttons as { action?: { type?: unknown } }[]).every((b) => b?.action?.type === "say"));
  return { kind, text: parts.join(" "), ...(values ? { shows: values } : {}), ...(runId ? { runId } : {}), ...(asks ? { asks: true } : {}) };
}

/** An approval or draft card (panel spec 3 + 4) as the harness reads it, in memory only (a draft's values never reach the report). */
export interface GateCard {
  kind: "approval" | "draft";
  /** open | pressed | done | declined | cancelled | failed (the server changes it in place). */
  state: string;
  runId?: string;
  /** approval: the header ("Submit on demoqa.com"), the facts, the primary button's words (absent: the user's step), the gate kind. */
  head?: string;
  facts?: string[];
  act?: string;
  gate?: string;
  /** draft: the app, who gets it, the subject and the full body as the card shows them. */
  app?: string;
  to?: string;
  subject?: string;
  body?: string;
}

/** The approval or draft part of a stored card (`data.approval` / `data.draft` on a text card), or null. Pure. */
export function gateCardOf(card: unknown): GateCard | null {
  const d = ((card ?? {}) as { data?: unknown }).data as Record<string, unknown> | undefined;
  if (!d || typeof d !== "object") return null;
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  const dr = d.draft as Record<string, unknown> | undefined;
  if (dr && typeof dr === "object") {
    const g: GateCard = { kind: "draft", state: str(dr.state) ?? "?", app: str(dr.app), to: str(dr.to) ?? "", body: str(dr.body) ?? "" };
    if (str(dr.runId)) g.runId = str(dr.runId);
    if (str(dr.subject) !== undefined) g.subject = str(dr.subject);
    return g;
  }
  const ap = d.approval as Record<string, unknown> | undefined;
  if (ap && typeof ap === "object") {
    const g: GateCard = { kind: "approval", state: str(ap.state) ?? "?", head: str(ap.head) ?? "", facts: Array.isArray(ap.facts) ? ap.facts.map(plainOf).filter(Boolean) : [], gate: str(ap.kind) };
    if (str(ap.runId)) g.runId = str(ap.runId);
    if (str(ap.act)) g.act = str(ap.act);
    return g;
  }
  return null;
}

/** The newest approval or draft card still waiting for a press (state "open"), or null. Pure. */
export function openGateCard<T extends { gate?: GateCard | null }>(rows: readonly T[]): (T & { gate: GateCard }) | null {
  const open = rows.filter((r): r is T & { gate: GateCard } => !!r.gate && r.gate.state === "open");
  return open.at(-1) ?? null;
}

/** A chat card row as the harness reads it: its chat, and the run it names (none for a plain text card). */
export interface ChatCardRow { role: string; kind: string; text: string; chatId?: string | null; runId?: string }

/**
 * Only this case's own cards (live run 4: an earlier case's run kept posting your_turn / run_progress cards into the next
 * case). A card is the case's own when it is in the case's chat (the chat its order went to; unknown = any chat) and it
 * names no run, or names one of the case's own runs. Pure.
 */
export function ownCards<T extends ChatCardRow>(rows: readonly T[], ownRunIds: readonly string[], chatId: string | null): T[] {
  return rows.filter((r) => (!chatId || !r.chatId || r.chatId === chatId) && (!r.runId || ownRunIds.includes(r.runId)));
}

/** Cards that are no answer: a site rule question, a wait card, the run's live progress, an approval or draft card (a stop, not
 *  FINORCH's words about the result) and the 👎 feedback question. */
const NOT_ANSWER = new Set(["rule_confirm", "your_turn", "run_progress", "approval", "draft", "feedback_ask"]);

/**
 * The run's answer: the words of the last assistant card that is not a site rule question, a wait card or the progress
 * card. When FINORCH's last words point at a card above ("the card below shows the star count"), the values that card
 * shows are added, so the answer is what the owner sees.
 */
export function finalAnswer(cards: { role: string; kind: string; text: string; shows?: string }[]): string {
  const said = cards.filter((k) => k.role === "assistant" && !NOT_ANSWER.has(k.kind));
  const last = said.at(-1);
  if (!last) return "";
  const shown = said.filter((k) => k.shows).at(-1)?.shows;
  return shown && !last.text.includes(shown) ? `${last.text} ${shown}` : last.text;
}

/**
 * Live run 7 (ti-upload-l4): a done run's own sentence ("I uploaded the file …") comes from the brain a few seconds after the
 * run's result card ("2 steps saved, 0 yours …"); the harness read the chat 3 s after the status and judged the result card
 * as the answer. True while the newest assistant card that may be an answer is the result card: its sentence is still due.
 */
export function endWordsPending(cards: { role: string; kind: string }[]): boolean {
  return cards.filter((k) => k.role === "assistant" && !NOT_ANSWER.has(k.kind)).at(-1)?.kind === "result";
}

/** "Last words" for a stuck or timed-out case: FINORCH's answer, else its last card's words (never raw JSON), else "-". */
export function lastWords(cards: { role: string; kind: string; text: string; shows?: string }[], max = 200): string {
  const w = finalAnswer(cards) || cards.filter((k) => k.role === "assistant").at(-1)?.text || "";
  return w.replace(/\s+/g, " ").trim().slice(0, max) || "-";
}

/**
 * Live run 8 (ae-search-l1/l4): FINORCH's own code-written bot-wall stop (training.ts siteRefused, botWallMessage: "<site> is
 * blocking automated browsing: ..."), as an error card, in plain words, or null. The site's verify page had gone from the tab
 * by the end of the case (no case tab), so the tab's wall reading missed it and a plain, honest stop was judged "stuck". Only
 * the error card counts: it is written by code, never by a model (a model's words could claim a wall that is not there).
 */
export function botStopOf(cards: { role: string; kind: string; text: string }[]): string | null {
  const k = cards.filter((c) => c.role === "assistant" && c.kind === "error" && (/\bis blocking automated browsing:/i.test(c.text) || NO_PLAYBACK.test(c.text))).at(-1);
  if (!k) return null;
  // D-r11 (owner default, 16 Dec 2026; undo = drop this branch): FINORCH's code-written "does not play videos in this browser"
  // stop counts as "blocked" like the bot check: the site refuses playback in the test browser (each video says "unavailable").
  const p = new RegExp(`([\\w.-]+\\.[a-z]{2,}) ${NO_PLAYBACK.source}`, "i").exec(k.text);
  if (p || NO_PLAYBACK.test(k.text)) return `FINORCH's no-playback stop (${p?.[1] ?? "the site"}: does not play videos in this browser)`;
  const m = /([\w.-]+\.[a-z]{2,}) is blocking automated browsing:\s*([^.]*)/i.exec(k.text);
  return m ? `FINORCH's bot-wall stop (${m[1]}: ${m[2]!.trim().slice(0, 120)})` : "FINORCH's bot-wall stop";
}

/**
 * D-r15 (live run 14): FINORCH's code-written stop for an AI account with no credit left (packages/shared AI_CREDIT_TERMS: the
 * chat line, the run's SETUP card, the router's error card). Such a case is "blocked" (a fault outside FINORCH, like a missing
 * key), so a run doc shows the real cause instead of many fails. Only FINORCH's own cards count, never the user's words.
 */
export function noCreditStop(cards: { role: string; kind: string; text: string }[]): boolean {
  return cards.some((c) => c.role === "assistant" && /\bThe AI account has no credit left\b/.test(c.text));
}
export const NO_CREDIT_REASON = "AI account has no credit";

/** The code-written words of FINORCH's no-playback stop (packages/snapshot site-block.ts playbackRefusedMessage). */
const NO_PLAYBACK = /does not play videos in this browser:/i;

/**
 * FINORCH's question back as a card, or null: a `missing_data` card (e.g. "Where should I do this?" with site choices), or
 * (panel feature 1) a card that asks a question and offers answers to tap (reply chips). The chips are never the question's
 * words and never an answer; an approval / draft card is a stop, not a question about the order.
 */
export function questionCard(cards: { role: string; kind: string; text: string; asks?: boolean }[]): string | null {
  return cards.filter((k) => k.role === "assistant" && (k.kind === "missing_data" || (k.asks === true && !NOT_ANSWER.has(k.kind) && /\?/.test(k.text)))).at(-1)?.text ?? null;
}
