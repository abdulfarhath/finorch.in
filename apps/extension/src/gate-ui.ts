// B5.5 "Your turn" state, shared by the service worker (writes) and the side panel (reads).
// One chrome.storage.session key holds the open gate: kind and times only, never a field value.
import { type GateKind, zGateKind } from "@orchesh/shared";
import { z } from "zod";

export const GATE_KEY = "gate";

export const zGateView = z.strictObject({
  kind: zGateKind,
  /** ms since epoch when the gate opened. */
  at: z.int().min(0),
  /** The user pressed Pause; Continue still resumes. */
  paused: z.boolean(),
});
export type GateView = z.infer<typeof zGateView>;

/** Worker: a gate is open (detected on the page or sent by the server). Same kind again keeps its time and pause. */
export async function onGate(kind: GateKind): Promise<void> {
  const open = await getGate();
  if (open?.kind === kind) return;
  await chrome.storage.session.set({ [GATE_KEY]: { kind, at: Date.now(), paused: false } satisfies GateView });
}

/** Worker: the user pressed Pause. */
export async function pauseGate(): Promise<void> {
  const open = await getGate();
  if (open) await chrome.storage.session.set({ [GATE_KEY]: { ...open, paused: true } satisfies GateView });
}

/** Worker: gate done (Continue sent), run stopped or ended, or device logged out. */
export function clearGate(): Promise<void> {
  return chrome.storage.session.remove(GATE_KEY);
}

export async function getGate(): Promise<GateView | undefined> {
  const raw = (await chrome.storage.session.get(GATE_KEY))[GATE_KEY];
  const parsed = zGateView.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}
