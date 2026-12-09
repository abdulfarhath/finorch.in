/**
 * D-run1 (owner, 6 Dec 2026 on /runs/<id>: "Why is this page so ugly? Plan it properly and redesign it."): the run
 * page as ONE card in the chat style. This module is pure (no React, no DB, no browser), so `run-card.test.ts` checks
 * the words, the one main button per state, and that no value name (`session.x`) shows above the details.
 * Input is the page's `RunView` (lib/run-view.ts) and the live extension level (the rail dot's source). Never a value.
 */
import { RUN_CARD_TERMS as W, RUN_TERMS } from "@orchesh/shared";
import type { RunView, StepState, FieldState } from "../../../../lib/run-view";
import type { RunPageAction } from "./actions";
import { handoffWords, siteName, workingLine } from "../../../../components/templates/handoff";

/** The rail dot's level (components/shell/shell-rules.ts ExtLevel), or null when the shell gave none. */
type LiveExt = "none" | "ok" | "connecting" | "broken" | null;
export type Tone = "live" | "wait" | "err" | "muted";
type CardDo = { kind: "action"; action: RunPageAction } | { kind: "tab" } | { kind: "link"; href: string };
export interface CardButton { words: string; do: CardDo; disabled?: boolean }
interface CardField { label: string; state: FieldState; word: string }
export interface DetailStep {
  text: string; state: StepState; word: string;
  /** M13.3: evidence id of the step's masked thumbnail (GET /api/evidence/:id); null = none. */
  thumb: string | null;
}

/** Feature #7: a file an extract step wrote; `href` is the owner's download route. */
export interface CardFile { name: string; href: string; note: string }

interface RunCard {
  head: { name: string; fullName: string; status: string; tone: Tone };
  title: string;
  /** Plain lines under the title, in order. */
  lines: string[];
  /** Field review only: label + state word. */
  fields: CardField[] | null;
  /** One line with an icon when something blocks the main button. */
  warn: string | null;
  /** Small grey line above the buttons. */
  note: string | null;
  /** Exactly ONE main button per state. */
  primary: CardButton;
  /** Text buttons after it. */
  texts: CardButton[];
  /** Feature #7: files to download (a result with extracted data); empty otherwise. */
  files: CardFile[];
  details: {
    /** Host on one line (ellipsis), the full host in its title. Null hides the row. */
    site: string | null;
    browser: string | null;
    /** Live extension words; null (live state unknown) hides the row. */
    extension: string | null;
    extensionTone: Tone;
    steps: DetailStep[];
    /** Value names with where they came from: field review only. */
    values: { name: string; source: string }[];
    time: string;
  };
}

const NAME_MAX = 40;
const TAG = /\[?\b(session|file)\.([a-z0-9_]+)\]?/gi;

/** A value name or tag in text becomes plain words: "[session.search_query]" -> "search query". */
export function plain(text: string): string {
  return text.replace(TAG, (_m, _k, n: string) => n.replace(/_/g, " ")).replace(/\s+/g, " ").trim();
}
const upperFirst = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** At most 40 characters, ending in "…" when cut. */
export function cut(text: string, max = NAME_MAX): string {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

export function extWords(level: LiveExt): { words: string; tone: Tone } | null {
  if (level === "ok") return { words: W.details.ext.ok, tone: "live" };
  if (level === "connecting") return { words: W.details.ext.connecting, tone: "muted" };
  if (level === "broken") return { words: W.details.ext.broken, tone: "err" };
  return null;
}

const STATUS_TONE: Record<RunView["run"]["status"], Tone> = {
  queued: "live", running: "live", waiting_human: "wait", paused: "wait", ready_to_submit: "wait", needs_repair: "wait",
  done: "live", failed: "err", stopped: "muted",
};

const STEP_WORD: Record<StepState, string> = {
  saved: "saved", done: "done", working: "working", your_turn: "your turn", next: "next", failed: "failed", unfinished: "not done",
};

/** "I pressed Send" on a mail / message site, else "I submitted" (handoffWords SUBMIT, D-108). */
export function submitWords(site: string | null): { button: string; title: string } {
  const button = handoffWords("SUBMIT", site).button;
  const where = siteName(site);
  return { button, title: button === "I pressed Send" ? W.review.titleSend(where) : W.review.titleSubmit(where) };
}

const secsBetween = (from: string | null, to: string) => (from ? (new Date(to).getTime() - new Date(from).getTime()) / 1000 : 0);
function tok(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}m`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

const B = W.buttons;
const act = (words: string, action: RunPageAction, disabled?: boolean): CardButton =>
  ({ words, do: { kind: "action", action }, ...(disabled ? { disabled } : {}) });
const tab: CardButton = { words: B.goToTab, do: { kind: "tab" } };

/** Card words for the four screens and the run statuses. */
function body(v: RunView): Pick<RunCard, "title" | "lines" | "fields" | "warn" | "note" | "primary" | "texts"> {
  const c = v.controls;
  const stop = c.stop ? [act(B.stop, "stop")] : [];
  const proof: CardButton[] = v.result && v.result.evidence.length > 0
    ? [{ words: B.proof, do: { kind: "link", href: `/runs/${v.run.id}/evidence` } }] : [];
  const none = { fields: null, warn: null, note: null };

  if (v.screen === "field_review") {
    const r = v.review;
    const words = submitWords(v.site);
    const fields = r && !r.error
      ? r.fields.map((f) => ({ label: upperFirst(plain(f.label || f.name).replace(/\s*\(from your order\)\s*$/i, "")), state: f.state, word: W.review.field[f.state] }))
      : null;
    const warn = !r || r.error ? W.review.error : r.blocking > 0 ? W.review.fixFirst : null;
    return {
      title: words.title,
      lines: [r && !r.error && r.fields.length === 0 ? W.review.none : W.review.lead],
      fields: fields && fields.length > 0 ? fields : null,
      warn,
      note: W.review.handBack,
      // Does what "all correct, i will submit" did: the run hands the tab back for the user's own Send / submit (R4).
      primary: act(words.button, "confirm", !c.confirm),
      texts: [tab, ...stop],
    };
  }

  if (v.screen === "your_turn") {
    const kind = v.gate?.kind ?? "BLOCKED";
    const words = handoffWords(kind, v.site);
    const own = kind === "BLOCKED" || kind === "MISSING_DATA" || kind === "PORTAL_DOWN";
    return {
      ...none,
      title: W.yourTurn.title(siteName(v.site)),
      lines: [own ? RUN_TERMS.gateDo[kind] : words.line],
      note: W.yourTurn.note,
      primary: c.continue ? act(words.button, "continue") : tab,
      texts: [...(c.continue ? [tab] : []), ...stop],
    };
  }

  if (v.screen === "result") {
    const r = v.result;
    if (v.run.status === "done" && r?.ruleEnd) {
      // Lane rules #9: the owner's failure rule ended the run: the outcome is the title, never a plain "Done".
      return { ...none, title: W.ruleStop.title(r.ruleEnd), lines: [W.ruleStop.lead], primary: act(B.runAgain, "retry"), texts: proof };
    }
    if (v.run.status === "done") {
      const lines: string[] = [v.draftSkillId ? W.done.learnt : W.done.noLearn];
      if (r?.receiptRef) lines.unshift(W.done.receipt(r.receiptRef));
      return v.draftSkillId
        ? { ...none, title: W.done.title, lines, primary: { words: B.save, do: { kind: "link", href: "/" } }, texts: [act(B.runAgain, "retry"), ...proof] }
        : { ...none, title: W.done.title, lines, primary: act(B.runAgain, "retry"), texts: proof };
    }
    if (v.run.status === "failed") {
      const lines = r?.failedStep ? [W.failed.at(plain(r.failedStep)), W.failed.lead] : [W.failed.lead];
      // Lane rules #10: a failed end check says what was missing (the owner's own rule words).
      if (r?.checkMissing) lines.unshift(W.failed.missing(r.checkMissing));
      return { ...none, title: W.failed.title, lines, primary: act(B.tryAgain, "retry"), texts: proof };
    }
    return { ...none, title: W.stopped.title, lines: [W.stopped.lead], primary: act(B.runAgain, "retry"), texts: proof };
  }

  // progress: working or paused
  if (v.run.status === "paused") {
    const lines: string[] = [W.paused.lead];
    if (v.run.pauseReason) lines.unshift(plain(v.run.pauseReason));
    return { ...none, title: W.paused.title, lines, primary: c.resume ? act(B.resume, "resume") : tab, texts: [...(c.resume ? [tab] : []), ...stop] };
  }
  if (v.run.status === "waiting_human") {
    return { ...none, title: W.waiting.title, lines: [W.waiting.lead], primary: { words: W.waiting.button, do: { kind: "link", href: "/" } }, texts: stop };
  }
  const training = v.run.mode === "training";
  const current = [...v.steps].reverse().find((s) => s.state === "working");
  // The live line first ("opening the chat with chinnu…"), the step count small under it.
  const line = current ? workingLine(current.intent) : v.steps.length === 0 ? W.working.starting
    : training ? W.working.learnLead : W.working.replayLead;
  const count = v.steps.length === 0 ? null
    : training ? W.working.stepsSaved(v.stepsSaved, v.stepsExpected) : W.working.stepsDone(v.stepsDone, v.stepsExpected);
  return {
    ...none,
    title: W.working.title,
    lines: [plain(line)],
    note: count,
    primary: tab,
    texts: [...(c.pause ? [act(B.pause, "pause")] : []), ...stop],
  };
}

/** The whole run page as data: header, one card, details. */
export function runCard(v: RunView, live: LiveExt): RunCard {
  const raw = (v.run.mode === "training" ? v.run.goal ?? v.subagent?.name : v.subagent?.name ?? v.run.goal) ?? v.session.title;
  const fullName = plain(raw || RUN_TERMS.runNo(v.run.no));
  const ext = extWords(live);
  const elapsed = secsBetween(v.run.startedAt ?? v.run.createdAt, v.run.endedAt ?? v.now);
  return {
    head: { name: cut(fullName), fullName, status: v.run.status === "done" && v.result?.ruleEnd ? W.ruleStop.status : W.status[v.run.status], tone: v.run.status === "done" && v.result?.ruleEnd ? "muted" : STATUS_TONE[v.run.status] },
    ...body(v),
    files: (v.result?.files ?? []).map((f) => ({
      name: f.name, href: `/api/extract/${encodeURIComponent(f.id)}`,
      note: `${f.rows} ${f.rows === 1 ? "row" : "rows"}${f.problems ? `, ${f.problems} to check` : ""}`,
    })),
    details: {
      site: v.site,
      browser: v.extension.device,
      extension: ext?.words ?? null,
      extensionTone: ext?.tone ?? "muted",
      steps: v.steps.map((s) => ({ text: s.intent, state: s.state, word: STEP_WORD[s.state], thumb: s.thumb })),
      values: v.review && !v.review.error
        ? v.review.fields.map((f) => ({ name: f.name, source: f.source ? RUN_TERMS.source[f.source] : RUN_TERMS.emptyCell }))
        : [],
      time: `${RUN_TERMS.duration(elapsed)}, ${tok(v.run.tokensTotal)} tokens`,
    },
  };
}

/** Every word shown above the details (tests: no `session.` there). */
export function wordsAboveDetails(card: RunCard): string[] {
  return [
    card.head.name, card.head.status, card.title, ...card.lines, ...(card.fields ?? []).flatMap((f) => [f.label, f.word]),
    card.warn ?? "", card.note ?? "", card.primary.words, ...card.texts.map((t) => t.words),
  ].filter(Boolean);
}
