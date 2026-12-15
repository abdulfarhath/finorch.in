/**
 * Panel feature 6 (owner spec, 15 Dec 2026): Take control / Hand back, enforced in the executor path (background.ts),
 * not only on screen. Pure decisions + one chrome.storage.session key; no DOM.
 *
 * - While the user has control (run view phase `taken_over`: the panel's Take control, or the app's, sent to us as
 *   `user_control`), the worker refuses every act in the run's tab: `do` (CLICK / TYPE / SELECT / UPLOAD / DRAG /
 *   SCROLL / OPEN, and the WAIT look too: no snapshot leaves while the user works), the approved click, the saved
 *   password fill, an extraction's next-page click, trusted (CDP) input and the gate's auto-continue.
 * - Hand back arms a look guard: no act runs until the worker has sent a fresh snapshot of the tab, and the first act
 *   after it must be made on that very snapshot (its epoch and page fingerprint). An act made on an older look is
 *   refused as `stale_target` (nothing ran) and a fresh snapshot follows, so the agent decides again on the page as
 *   the user left it.
 * The agent never types an OTP, password or captcha in any case: the page executor refuses those boxes (`gate`,
 * page/execute.ts R1; tested in page/execute-gates.test.ts).
 */
import { z } from "zod";
import type { RunView } from "./run-ui.ts";

export const HAND_BACK_KEY = "handBack";

const zHandBack = z.strictObject({
  runId: z.string(),
  /** `need`: no fresh look yet since the hand back; `armed`: the look was sent, the next act must be made on it. */
  look: z.enum(["need", "armed"]),
  epoch: z.int().min(0).optional(),
  sig: z.string().regex(/^[0-9a-f]{16}$/).optional(),
});
export type HandBack = z.infer<typeof zHandBack>;

/** The ways the worker can touch a page. Every one of them is refused while the user has control. */
export type InputPath = "do" | "approve_click" | "secret_fill" | "extract_next" | "cdp" | "auto_continue";

/** True while the user has control of the run's tab (`runId`). Another run's view holds nothing here. */
export const userHasControl = (v: Pick<RunView, "runId" | "phase"> | undefined, runId: string | undefined): boolean =>
  !!v && !!runId && v.runId === runId && v.phase === "taken_over";

/** Why `path` may not touch the page now (`taken_over`), or undefined. One rule for every path (see the header). */
export function controlRefusal(v: Pick<RunView, "runId" | "phase"> | undefined, runId: string | undefined, _path: InputPath): "taken_over" | undefined {
  return userHasControl(v, runId) ? "taken_over" : undefined;
}

/** Hand back: arm the look guard for `runId`. */
export const handBack = (runId: string): HandBack => ({ runId, look: "need" });

/** A snapshot of the run tab was sent: a `need` guard becomes `armed` on that look. Other states are unchanged. */
export function lookSent(h: HandBack | undefined, runId: string, epoch: number, sig: string): HandBack | undefined {
  if (!h || h.runId !== runId || h.look !== "need") return h;
  return { runId, look: "armed", epoch, ...(/^[0-9a-f]{16}$/.test(sig) ? { sig } : {}) };
}

type Act = { op: string; target_id?: number | undefined };
type Extra = { epoch?: number | undefined; page_sig?: string | undefined } | null;

/**
 * The look guard's verdict for one `do` after a hand back: `go` (no guard, a WAIT look, or the act was made on the
 * fresh look: the guard is done, `next` is undefined), or `stale` (nothing runs; the result is `stale_target` and a
 * fresh snapshot follows).
 */
export function handBackVerdict(h: HandBack | undefined, runId: string, act: Act | undefined, x: Extra): { go: true; next: HandBack | undefined } | { go: false } {
  if (!h || h.runId !== runId) return { go: true, next: h?.runId === runId ? h : undefined };
  if (act?.op === "WAIT") return { go: true, next: h }; // a look: its snapshot is the fresh look
  if (h.look === "need") return { go: false };
  if (act?.target_id === undefined) return { go: true, next: undefined }; // OPEN / page SCROLL: the server has seen the fresh look
  const same = x?.epoch === h.epoch && (x?.page_sig === undefined || h.sig === undefined || x.page_sig === h.sig);
  return same ? { go: true, next: undefined } : { go: false };
}

/** The pure gate of one `do` in the worker: the held check first (gate, human step, pause, user control), then the look guard. */
export function actGate(o: { held: string | undefined; handBack: HandBack | undefined; runId: string; act: Act | undefined; x: Extra }):
  | { run: true; next: HandBack | undefined }
  | { run: false; failure: string; snapshot: boolean } {
  if (o.held) return { run: false, failure: o.held, snapshot: false }; // FX7.1: nothing runs and no snapshot is taken
  const v = handBackVerdict(o.handBack, o.runId, o.act, o.x);
  return v.go ? { run: true, next: v.next } : { run: false, failure: "stale_target", snapshot: true };
}

// ── storage (worker writes, kept across worker restarts) ─────────────────────────────────────────────────────────

export async function getHandBack(): Promise<HandBack | undefined> {
  const p = zHandBack.safeParse((await chrome.storage.session.get(HAND_BACK_KEY))[HAND_BACK_KEY]);
  return p.success ? p.data : undefined;
}

export async function setHandBack(h: HandBack | undefined): Promise<void> {
  if (h) await chrome.storage.session.set({ [HAND_BACK_KEY]: h });
  else await chrome.storage.session.remove(HAND_BACK_KEY);
}
