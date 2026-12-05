/** @jsxRuntime automatic */
import { createContext, useContext, useId, type ReactNode } from "react";
import {
  CircleCheck, CircleDashed, CircleDot, CirclePause, CircleX, Hand, Loader, OctagonX, ShieldCheck, type LucideIcon,
} from "lucide-react";
import type { OnTemplateAction } from "./actions";
import type { AvatarState, RuleVerdict, RunStatus, StepMethod } from "./shared-shim";
import { TERMS } from "./shared-shim";

export type RendererProps<D> = { data: D; onAction: OnTemplateAction };

type Tone = "live" | "wait" | "err" | "";

/** State = icon + word + colour, never colour only. */
export function StateWord({ icon: Icon, word, tone }: { icon: LucideIcon; word: string; tone: Tone }) {
  return (
    <span className={`readout tpl-state ${tone}`}>
      <Icon aria-hidden="true" size={14} />
      {word}
    </span>
  );
}

export const RUN_STATE: Record<RunStatus, { icon: LucideIcon; word: string; tone: Tone; avatar: AvatarState }> = {
  queued: { icon: CircleDashed, word: "queued", tone: "", avatar: "idle" },
  running: { icon: Loader, word: TERMS.stateLabel.working, tone: "live", avatar: "working" },
  waiting_human: { icon: Hand, word: TERMS.stateLabel.waiting, tone: "wait", avatar: "waiting" },
  paused: { icon: CirclePause, word: "paused", tone: "", avatar: "idle" },
  ready_to_submit: { icon: Hand, word: TERMS.stateLabel.waiting, tone: "wait", avatar: "waiting" },
  done: { icon: CircleCheck, word: TERMS.stateLabel.done, tone: "live", avatar: "done" },
  failed: { icon: CircleX, word: TERMS.stateLabel.blocked, tone: "err", avatar: "blocked" },
  stopped: { icon: OctagonX, word: "stopped", tone: "err", avatar: "blocked" },
};

export const STEP_STATE = {
  todo: { icon: CircleDashed, word: "to do", tone: "" },
  running: { icon: CircleDot, word: TERMS.stateLabel.working, tone: "live" },
  waiting: { icon: Hand, word: TERMS.stateLabel.waiting, tone: "wait" },
  done: { icon: CircleCheck, word: TERMS.stateLabel.done, tone: "live" },
  failed: { icon: CircleX, word: TERMS.stateLabel.blocked, tone: "err" },
} as const satisfies Record<string, { icon: LucideIcon; word: string; tone: Tone }>;

export const VERDICT: Record<RuleVerdict, { icon: LucideIcon; word: string; tone: Tone }> = {
  allow: { icon: ShieldCheck, word: "allow", tone: "live" },
  human: { icon: Hand, word: "you do it", tone: "wait" },
  stop: { icon: OctagonX, word: "stop", tone: "err" },
};

/** UI label for a step method; "human" shows as "you". */
export function methodWord(m: StepMethod | null): string {
  if (m === null) return "";
  return m === "human" ? "you" : m;
}

/**
 * Card frame: Hallmark `.well.card`, labelled by its heading. M4 W2 (owner, 6 Dec 2026: "small, neat and simple"): in the
 * chat the card sits in a bubble with no border of its own and no icon tile; the title is one line ("…" when long, the full
 * text stays in the DOM and in the tooltip).
 */
export function Shell({
  title,
  tone,
  children,
  actions,
  label,
}: {
  title: ReactNode;
  tone?: "wait" | "err";
  children?: ReactNode;
  actions?: ReactNode;
  /** Accessible name when the visible title is not a good one. */
  label?: string;
}) {
  const id = useId();
  return (
    <article
      className={`well card${tone ? ` tpl-card--${tone}` : ""}`}
      aria-labelledby={label ? undefined : id}
      aria-label={label}
    >
      <h3 id={id} className="tpl-title tpl-one-line" title={typeof title === "string" ? title : undefined}>
        {title}
      </h3>
      {children}
      {actions && <div className="btns">{actions}</div>}
    </article>
  );
}

/**
 * M10 I7 (owner: "like Claude Code"; TASTE: one main button): false inside every card but the newest one that needs
 * the user (Chat.tsx, `newestActionable`). A primary button there is drawn as a secondary one. Default true, so a card
 * rendered alone (tests, other pages) keeps its primary.
 */
export const PrimaryOk = createContext(true);

/**
 * M10 I7: an answer said as words: one sentence (or two) and an inline row of small buttons, no title bar, no frame
 * of its own (the chat bubble is the frame). `label` names it for screen readers.
 */
export function Say({ label, children, actions, foot }: { label: string; children?: ReactNode; actions?: ReactNode; foot?: ReactNode }) {
  return (
    <article className="card tpl-say" aria-label={label}>
      {children}
      {actions && <div className="btns tpl-acts">{actions}</div>}
      {foot}
    </article>
  );
}

/** Card button (M4 W2): 28px tall, 13px text, 8px corners. One primary per card; the others are text (ghost) buttons. */
export function Btn({
  primary,
  onClick,
  children,
  type = "button",
  disabled,
  describedBy,
  label,
}: {
  primary?: boolean;
  onClick?: () => void;
  children: ReactNode;
  type?: "button" | "submit";
  disabled?: boolean;
  describedBy?: string;
  /** Accessible name when the visible words are short (e.g. "edit" in a table row). */
  label?: string;
}) {
  const ok = useContext(PrimaryOk);
  return (
    <button
      type={type}
      className={`btn tpl-btn ${primary ? (ok ? "btn--primary" : "btn--secondary") : "btn--ghost"}`}
      onClick={onClick}
      disabled={disabled}
      aria-describedby={describedBy}
      aria-label={label}
    >
      {children}
    </button>
  );
}

// ---- formatting (deterministic: fixed locale and time zone, so server and client render the same) ----
const DATE = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const DATE_TIME = new Intl.DateTimeFormat("en-IN", {
  day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata",
});

export const fmtDate = (iso: string) => DATE.format(new Date(iso)).toLowerCase();
export const fmtDateTime = (iso: string) => DATE_TIME.format(new Date(iso)).toLowerCase();

export function fmtTokens(n: number): string {
  if (n < 1000) return `${n} tok`;
  if (n < 1_000_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k tok`;
  return `${(n / 1_000_000).toFixed(2).replace(/0+$/, "").replace(/\.$/, "")}m tok`;
}

export function fmtDuration(sec: number): string {
  if (sec < 60) return `${sec} s`;
  const m = Math.round(sec / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

export function fmtBytes(b: number): string {
  if (b < 1024) return `${b} b`;
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} kb`;
  return `${(b / (1024 * 1024)).toFixed(1)} mb`;
}

/** "0–2k tok" */
export const fmtTokenRange = (min: number, max: number) => `${fmtTokens(min).replace(/ tok$/, "")}–${fmtTokens(max)}`;

export const pct = (score: number) => `${Math.round(score * 100)} %`;

/** Shown while the enricher has not added facts yet. */
export function Pending({ what }: { what: string }) {
  return (
    <p className="note" role="status">
      loading {what}
    </p>
  );
}
