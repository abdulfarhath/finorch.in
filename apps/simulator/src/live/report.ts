// The live report (docs/review/live/<date>.md): one section per case with per-step timings, model calls and the
// failure reason. Plain words; never a key, a value typed into a site, or a page's personal data.

export type Verdict = "pass" | "fail" | "stuck" | "blocked" | "timeout" | "error" | "not-run";

export interface StepRow { at: number; stepId: string; ok: boolean; method: string; failure: string | null; ms: number | null; aiTurns: number | null }
export interface CallRow { at: number; purpose: string; model: string; inT: number; outT: number; ms: number }
export interface CardRow { at: number; role: string; kind: string; text: string }

export interface CaseResult {
  id: string;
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
}

export interface Preflight { host: string; ok: boolean; detail: string }

export interface ReportInput {
  date: string;
  appUrl: string;
  extId: string;
  keyPresent: boolean;
  freeMode: boolean | null;
  preflight: Preflight[];
  plumbing: { what: string; ok: boolean; detail: string }[];
  cases: CaseResult[];
  ownerTodo: string[];
}

const s = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
/** One table cell: no pipes or new lines. */
export const cell = (t: string, max = 160) => t.replace(/\|/g, "/").replace(/\s+/g, " ").trim().slice(0, max);

export function renderReport(r: ReportInput): string {
  const out: string[] = [];
  const passed = r.cases.filter((c) => c.verdict === "pass").length;
  out.push(`# Live real-site test, ${r.date}`, "");
  out.push(`Harness: \`scripts/live/run.sh\` (code in \`apps/simulator/src/live/\`). App ${r.appUrl}, extension id \`${r.extId}\`, free mode ${r.freeMode === null ? "unknown" : r.freeMode ? "ON" : "OFF"}, Anthropic key ${r.keyPresent ? "present" : "MISSING"}.`, "");
  out.push(`**Result: ${passed} of ${r.cases.length} cases passed.**`, "");
  if (r.ownerTodo.length) {
    out.push("## What the owner must do", "");
    for (const t of r.ownerTodo) out.push(`- ${t}`);
    out.push("");
  }
  out.push("## Plumbing", "", "| Check | OK | Detail |", "|---|---|---|");
  for (const p of r.plumbing) out.push(`| ${cell(p.what)} | ${p.ok ? "yes" : "NO"} | ${cell(p.detail, 300)} |`);
  out.push("", "## Site reach (from the test browser, through the container's proxy)", "", "| Host | Reached | Detail |", "|---|---|---|");
  for (const p of r.preflight) out.push(`| ${p.host} | ${p.ok ? "yes" : "NO"} | ${cell(p.detail, 200)} |`);
  out.push("", "## Cases", "", "| Case | Verdict | Time | Model calls | Steps | Reason |", "|---|---|---|---|---|---|");
  for (const c of r.cases) out.push(`| ${c.id} | ${c.verdict} | ${s(c.ms)} | ${c.calls.length} | ${c.steps.length} | ${cell(c.reason)} |`);
  for (const c of r.cases) {
    out.push("", `### ${c.id}: ${c.verdict}`, "", `Order: "${cell(c.order, 300)}"`, "", `Allowed outcome: ${c.outcome}`, "");
    out.push(`Reason: ${c.reason}`, "");
    out.push(`Runs: ${c.runIds.join(", ") || "none"}; last status ${c.runStatus ?? "-"}; time ${s(c.ms)}.`);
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
