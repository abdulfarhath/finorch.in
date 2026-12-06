/** Readout formatters shared by the list pages (FX8.1 runs, FX8.2 officers / soldier, FX8.5 files). Numbers only, never values. */
import { RUNS_TERMS } from "@orchesh/shared";

const TZ = "Asia/Kolkata";

/** Short run number for readouts ("run 0f3a"): the run page and the files list only, where it is an id. */
export const runNo = (id: string) => id.replace(/-/g, "").slice(-4);

/**
 * How a run is named in the chat, cards and side panel: its order, else its saved subagent, in quotes
 * ("run “message hi to chinnu…”"). Never the id letters: "run aeea" was read as the name of a skill.
 */
export function runName(r: { subagent?: string | null; goal?: string | null }): string {
  const s = (r.goal ?? r.subagent ?? "").replace(/\s+/g, " ").trim() || "training";
  return `“${s.length > 32 ? `${s.slice(0, 31)}…` : s}”`;
}

/** 640 · 1.4k · 1.2m. */
export function fmtTok(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return `${(n / 1_000_000).toFixed(2).replace(/0$/, "").replace(/\.0$/, "")}m`;
}

const day = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });

/** 10:31 today · yesterday · 19 nov. */
export function fmtWhen(d: Date, now = new Date()): string {
  if (day(d) === day(now)) return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
  if (day(d) === day(new Date(now.getTime() - 86_400_000))) return RUNS_TERMS.yesterday;
  return fmtDay(d);
}

/** 19 nov. */
export const fmtDay = (d: Date) =>
  d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: TZ }).toLowerCase();

/** 84 kb · 1.2 mb. */
export function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} b`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} kb`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} mb`;
}

/** Machine-readable time for <time dateTime>. */
export const iso = (d: Date) => d.toISOString();
