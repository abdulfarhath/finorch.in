/**
 * U11 (D-170): the mic button's state machine (pure). idle -> loading -> listening -> finishing -> idle.
 * loading covers the model start (first use: download with %) and the mic permission question.
 */
import { VOICE_TERMS as V } from "@orchesh/shared";

export type VoiceErrorKind = keyof typeof V.errors;

/** An error the page shows in plain words (VOICE_TERMS.errors). */
export class VoiceError extends Error {
  constructor(readonly kind: VoiceErrorKind) {
    super(`voice: ${kind}`);
  }
}

export type MicState =
  | { kind: "idle"; note?: "nothing" }
  | { kind: "loading"; pct: number | null; first: boolean }
  | { kind: "listening" }
  | { kind: "finishing" }
  | { kind: "error"; error: VoiceErrorKind };

export type MicEvent =
  | { type: "press"; ready: boolean }
  | { type: "progress"; pct: number }
  | { type: "listening" }
  | { type: "silence" }
  | { type: "done"; heard: boolean }
  | { type: "fail"; error: VoiceErrorKind }
  | { type: "cancel" };

export function micStep(s: MicState, e: MicEvent): MicState {
  if (e.type === "cancel") return { kind: "idle" };
  switch (s.kind) {
    case "idle":
    case "error":
      return e.type === "press" ? { kind: "loading", pct: null, first: !e.ready } : s;
    case "loading":
      if (e.type === "press") return { kind: "idle" };
      if (e.type === "progress") return { ...s, pct: Math.min(100, Math.max(s.pct ?? 0, Math.round(e.pct))) };
      if (e.type === "listening") return { kind: "listening" };
      if (e.type === "fail") return { kind: "error", error: e.error };
      return s;
    case "listening":
      if (e.type === "press" || e.type === "silence") return { kind: "finishing" };
      if (e.type === "fail") return { kind: "error", error: e.error };
      return s;
    case "finishing":
      if (e.type === "done") return e.heard ? { kind: "idle" } : { kind: "idle", note: "nothing" };
      if (e.type === "fail") return { kind: "error", error: e.error };
      return s;
  }
}

/** The one status line under the order box (aria-live). Empty = nothing to say. */
export function micLine(s: MicState): string {
  switch (s.kind) {
    case "idle":
      return s.note === "nothing" ? V.heardNothing : "";
    case "loading":
      if (s.pct === null) return s.first ? V.loading(null) : "";
      return s.first && s.pct < 100 ? `${V.loading(s.pct)} ${V.firstTime}` : V.loading(s.pct);
    case "listening":
      return V.listening;
    case "finishing":
      return V.finishing;
    case "error":
      return V.errors[s.error];
  }
}

/**
 * D-rev17: the words a screen reader hears (aria-live). Model progress is said only at 0, 50 and 100%, so the
 * reader is not flooded; the screen shows the exact % (`micLine`). Other states: the same words as the screen.
 */
export function micSpoken(s: MicState): string {
  if (s.kind !== "loading") return micLine(s);
  if (s.pct === null && !s.first) return "";
  const p = s.pct ?? 0;
  return V.loading(p >= 100 ? 100 : p >= 50 ? 50 : 0);
}
