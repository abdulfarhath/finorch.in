"use client";

/**
 * U11 (D-170): the order box's voice hook. Wraps lib/voice/controller.ts: live words go into the box at the caret
 * (lib/voice/box-merge.ts) and stay plain text in the box. Sending is the box's own send, so voice text gets the
 * same PII check as typed text (giveOrder -> scanPii in app/(app)/chat/actions.ts). The engine code loads only on
 * the first press, and only when the feature check passes.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { mapCaret, placeVoiceText, trackEdit, type Region } from "@/lib/voice/box-merge";
import { VoiceController } from "@/lib/voice/controller";
import type { SpeechEngine } from "@/lib/voice/engine";
import { voiceEnabled } from "@/lib/voice/engine";
import { micLine, micSpoken, type MicState } from "@/lib/voice/mic-state";

/** Inlined at build: NEXT_PUBLIC_VOICE from the env, NEXT_PUBLIC_VOICE_ENGINE from next.config.ts. */
export const VOICE_ON = voiceEnabled({
  NEXT_PUBLIC_VOICE: process.env.NEXT_PUBLIC_VOICE,
  NEXT_PUBLIC_VOICE_ENGINE: process.env.NEXT_PUBLIC_VOICE_ENGINE,
});

/**
 * D-rev17: the worker engine is imported only inside this build-time branch. With the feature off both values are
 * constants that do not match, so webpack and Turbopack drop the branch: no voice worker and no
 * '@huggingface/transformers' import is in the bundle (a webpack build then needs no package either).
 */
async function whisperEngine(): Promise<SpeechEngine> {
  if (process.env.NEXT_PUBLIC_VOICE === "1" && process.env.NEXT_PUBLIC_VOICE_ENGINE === "1") {
    const { createWhisperEngine } = await import("@/lib/voice/whisper-engine");
    return createWhisperEngine();
  }
  throw new Error("voice input is off");
}

type Options = {
  text: string;
  setText: (t: string) => void;
  box: RefObject<HTMLTextAreaElement | null>;
  /** The box's maxLength. */
  max: number;
  /** Send the order when the voice turn ends (off by default: the user reads and edits first). */
  sendAtOnce?: boolean;
  onSend?: () => void;
};

export function useVoice(o: Options) {
  const [state, setState] = useState<MicState>({ kind: "idle" });
  const latest = useRef(o);
  const text = useRef(o.text);
  const region = useRef<Region | null>(null);
  const ctl = useRef<VoiceController | null>(null);
  /** D-rev17: the caret to put back after a partial changed the box (else the browser moves it to the end). */
  const caret = useRef<{ start: number; end: number } | null>(null);
  useLayoutEffect(() => {
    const c = caret.current;
    const el = o.box.current;
    caret.current = null;
    if (c && el && document.activeElement === el) el.setSelectionRange(c.start, c.end);
  }, [o.text, o.box]);
  useEffect(() => {
    latest.current = o;
    text.current = o.text;
  });
  useEffect(() => () => ctl.current?.dispose(), []);
  // "Send at once": after the final words are in the box (the next render), the box's own send runs.
  const [sendTick, setSendTick] = useState(0);
  useEffect(() => {
    if (sendTick > 0) latest.current.onSend?.();
  }, [sendTick]);

  const controller = useCallback(() => {
    ctl.current ??= new VoiceController({
      loadEngine: async (onProgress) => {
        const engine = await whisperEngine();
        try {
          await engine.load(onProgress);
        } catch (e) {
          engine.dispose();
          throw e;
        }
        return engine;
      },
      openMic: async (onFrames) => (await import("@/lib/voice/mic")).openMic(onFrames),
      onState: setState,
      onStart: () => {
        const el = latest.current.box.current;
        const at = el ? Math.min(el.selectionEnd ?? text.current.length, text.current.length) : text.current.length;
        region.current = { at, len: 0 };
      },
      onText: (voice, final) => {
        const r0 = region.current;
        if (!r0) return;
        const r = placeVoiceText(text.current, r0, voice, latest.current.max);
        const el = latest.current.box.current;
        if (el) caret.current = { start: mapCaret(el.selectionStart, r0, r.region), end: mapCaret(el.selectionEnd, r0, r.region) };
        region.current = final ? null : r.region;
        text.current = r.text;
        latest.current.setText(r.text);
        if (final && latest.current.sendAtOnce && r.text.trim()) setSendTick((n) => n + 1);
      },
    });
    return ctl.current;
  }, []);

  return {
    enabled: VOICE_ON,
    state,
    /** What the screen shows (exact %). */
    line: micLine(state),
    /** What a screen reader hears (progress only at 0, 50, 100%). */
    spoken: micSpoken(state),
    press: () => controller().press(),
    /** The user changed the box while voice words are live: keep their edit, move the voice region. */
    edited: (next: string) => {
      const r = region.current;
      if (r) {
        const e = trackEdit(text.current, next, r);
        region.current = e.region;
        if (e.cut) ctl.current?.cut();
      }
      text.current = next;
    },
    /**
     * D-rev17: Enter while voice is on. Stops, waits for the last words, then sends through the box's own send
     * (the next render, so the send sees the final text). True = it took over; the caller sends nothing now.
     */
    finishThenSend: (): boolean => {
      const c = ctl.current;
      if (!c || c.state.kind === "idle" || c.state.kind === "error") return false;
      void c.finish().then((ok) => {
        // "send at once" already sends on the final words; one send only.
        if (ok && !latest.current.sendAtOnce) setSendTick((n) => n + 1);
      });
      return true;
    },
    /** The order was sent (or the box was cleared): stop listening, write nothing more. */
    cancel: () => {
      region.current = null;
      ctl.current?.cancel();
    },
  };
}
