/** @jsxRuntime automatic */
/**
 * U11 (D-170): the mic button in the order box, left of send. Press = talk; press again (or 1.5 s of silence) = stop.
 * Renders nothing when the voice feature is off (NEXT_PUBLIC_VOICE=1 and the speech package installed).
 * The status line (model %, listening, errors) is the order box's aria-live line.
 * D-rev17: one constant name ("voice input"); the state shows only through aria-pressed (listening) and aria-busy
 * (model loading, last words being written).
 */
import { LoaderCircle, Mic } from "lucide-react";
import { VOICE_TERMS as V } from "@orchesh/shared";
import type { MicState } from "../../lib/voice/mic-state";

export function MicButton({ enabled, state, onPress }: { enabled: boolean; state: MicState; onPress: () => void }) {
  if (!enabled) return null;
  const listening = state.kind === "listening";
  const busy = state.kind === "loading" || state.kind === "finishing";
  return (
    <button
      type="button"
      className="order-round order-mic"
      aria-label={V.label}
      title={V.talk}
      aria-pressed={listening}
      aria-busy={busy}
      disabled={state.kind === "finishing"}
      data-state={state.kind}
      onClick={onPress}
    >
      {busy ? <LoaderCircle aria-hidden="true" size={18} className="order-mic__spin" /> : <Mic aria-hidden="true" size={18} />}
      {listening && <span className="order-mic__dot" aria-hidden="true" />}
    </button>
  );
}
