// B5.5 "Your turn" state, shared by the service worker (writes) and the side panel (reads).
// One chrome.storage.session key holds the open gate: kind and times only, never a field value.
import { type HandoverKind, zHandoverKind } from "@orchesh/shared";
import { z } from "zod";

const GATE_KEY = "gate";

const zGateView = z.strictObject({
  kind: zHandoverKind,
  /** ms since epoch when the gate opened. */
  at: z.int().min(0),
  /** The user pressed Pause; Continue still resumes. */
  paused: z.boolean(),
  /**
   * A hand-over at a guarded control, not a gate the page shows (A-67): `declaration` = tick the declaration, then use
   * the page's button; `nav` = open the next page through its link or tab. Absent: the page shows the gate itself.
   */
  guard: z.enum(["declaration", "nav"]).optional(),
  /**
   * D-core2-2d (D-cc2): the server's gate id when the chat asks "Click <label>?" [Yes] [No] for this SUBMIT gate. The
   * panel's main button is then that [Yes]: it sends `approve` with this id; the server clicks only for this gate.
   */
  approveId: z.string().min(1).max(64).optional(),
  /** Panel spec 4: the gate is a Send whose draft card waits in the chat. The panel then has no send button (draft-card.ts). */
  draft: z.literal(true).optional(),
});
export type GateView = z.infer<typeof zGateView>;

/** Worker: a gate is open (detected on the page or sent by the server). Same kind again keeps its time and pause. */
export async function onGate(kind: HandoverKind, guard?: GateView["guard"]): Promise<void> {
  const open = await getGate();
  if (open?.kind === kind && open.guard === guard) return;
  const view: GateView = { kind, at: open?.kind === kind ? open.at : Date.now(), paused: open?.kind === kind ? open.paused : false };
  if (guard) view.guard = guard;
  await chrome.storage.session.set({ [GATE_KEY]: view });
}

/** Worker: the server announced the open SUBMIT gate as an approve gate (its id). Another kind: nothing. */
export async function setGateApprove(kind: HandoverKind, gateId: string): Promise<void> {
  const open = await getGate();
  if (open?.kind === kind && kind === "SUBMIT") await chrome.storage.session.set({ [GATE_KEY]: { ...open, approveId: gateId } satisfies GateView });
}

/** Worker: the server announced the open SUBMIT gate as a draft gate (panel spec 4): only the chat card's Send sends it. */
export async function setGateDraft(kind: HandoverKind): Promise<void> {
  const open = await getGate();
  if (open?.kind === kind && kind === "SUBMIT") {
    const { approveId: _drop, ...rest } = open;
    await chrome.storage.session.set({ [GATE_KEY]: { ...rest, draft: true } satisfies GateView });
  }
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
