/** @jsxRuntime automatic */
/**
 * U11 (D-170): the mic button in the order box, left of send. Press = talk; press again (or 1.5 s of silence) = stop.
 * Renders nothing when the voice feature is off (NEXT_PUBLIC_VOICE=1 and the speech package installed).
 * The status line (model %, listening, errors) is the order box's aria-live line.
 */
import { LoaderCircle, Mic } from "lucide-react";
import { micLabel, type MicState } from "../../lib/voice/mic-state";

export function MicButton({ enabled, state, onPress }: { enabled: boolean; state: MicState; onPress: () => void }) {
  if (!enabled) return null;
  const listening = state.kind === "listening";
  const busy = state.kind === "loading" || state.kind === "finishing";
  return (
    <button
      type="button"
      className="order-round order-mic"
      aria-label={micLabel(state)}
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
