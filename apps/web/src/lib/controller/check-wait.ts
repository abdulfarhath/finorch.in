/**
 * CORE2-2 step 4 (D-core2-2d): the controller's `check_wait`, the one place where the user's "done" at a wait is
 * checked before anything closes. [done] in the chat, "its done" typed, the run page's "I did it" and the side
 * panel's "i did it, continue" all reach it (handle.ts runAction `check_wait`), so one check gates them alike.
 *
 * Today it resolves to `ok` for every wait: that is the current [done] behaviour (the bound effects then close the gate,
 * save the stuck step, or refuse a SUBMIT wait with no send seen, chat/actions.ts checkPost).
 *
 * CORE2-4 extends THIS function with postconditions (SPEC-5 CORE2-4): read the facts below, return
 * `not_yet(reason)` when the page does not show the wait done yet. Rules for the extension:
 * - pure and value-blind: the facts carry kinds, ids and page signatures, never a typed value (R2/R3);
 * - `reason` is the one plain-words reply the user reads (nothing closes, nothing is claimed: the user may press
 *   again after doing the step);
 * - never turn a SUBMIT / PAYMENT / OTP / CAPTCHA / DSC wait into a click: `ok` only lets the bound effect run, and
 *   Submit/Send is still clicked only after the user's Yes for that gate id (D-cc2).
 */
import type { RunMode } from "@orchesh/shared";
import type { ControllerState, WaitKind } from "./state";

/** What the page shows now. CORE2-4 adds its postcondition inputs here (page signature, observed checks). */
export type PageFacts = {
  /** The run's page has a password / secret field (state.ts `secretField`). */
  secretField: boolean;
};

/** The run, its open gate and its page at the moment the user says "done". */
export type WaitFacts = {
  run: { id: string; mode: RunMode | null };
  /** The open gate row, or null (a stuck step, the field review). */
  gate: { id: string; kind: string } | null;
  wait: WaitKind | null;
  page: PageFacts;
};

export type WaitCheck = { ok: true } | { ok: false; notYet: string };

export const waitOk = (): WaitCheck => ({ ok: true });
export const notYet = (reason: string): WaitCheck => ({ ok: false, notYet: reason });

/** The facts of the controller state (null with no run: nothing to check). */
export function waitFacts(s: ControllerState): WaitFacts | null {
  if (!s.runId) return null;
  return {
    run: { id: s.runId, mode: s.mode },
    gate: s.gateId && s.gateKind ? { id: s.gateId, kind: s.gateKind } : null,
    wait: s.wait,
    page: { secretField: s.secretField },
  };
}

/**
 * ok | not_yet(reason). Today: ok (the current [done] behaviour). CORE2-4 adds its postconditions here. Async (D-rev24
 * 5), so a postcondition may read the page (a fresh snapshot) or the DB before it answers.
 */
export async function checkWait(_f: WaitFacts): Promise<WaitCheck> {
  return waitOk();
}

/** The type of `checkWait`, for a test or a later registry to pass its own (HandleDeps.checkWait). */
export type CheckWait = typeof checkWait;
