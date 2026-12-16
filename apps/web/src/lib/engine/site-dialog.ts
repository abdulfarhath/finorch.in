/**
 * D-dialog1 (owner 16 Dec 2026, "Finorca presses OK"): the server's side of a site's native box (alert, confirm,
 * beforeunload, prompt) that opened right after FINORCH's own act. The extension presses OK on alert / confirm /
 * beforeunload and reports each box on the act's `result` (or the approved click's `approved`) as kind + who + the
 * message LENGTH (never the text: it may hold the user's values). A prompt asks for typed text: FINORCH leaves it for
 * the user, the result fails with `dialog` and no snapshot follows; the run hands that one step to the user.
 * Pure: the words for the run's step log (run_trail), the explorer's one-shot note and the hand-off.
 */
import type { SiteDialog } from "@orchesh/shared";
import type { TrailInput } from "@orchesh/db";

/** The words a box kind is called in plain English. */
const BOX: Record<SiteDialog["kind"], string> = {
  alert: "message box",
  confirm: "confirm box",
  prompt: "question box",
  beforeunload: "leave-page box",
};

/** One run_trail row per box (the run's step log): action DIALOG, a code-made note, never the box's text. */
export function dialogTrail(dialogs: readonly SiteDialog[] | undefined, stepId: string | null): TrailInput[] {
  return (dialogs ?? []).map((d) => ({
    stepId,
    action: "DIALOG",
    target: null,
    outcome: d.by === "finorca" ? "ok" : "human",
    repairNote: d.by === "finorca"
      ? `FINORCH pressed OK on the site's ${BOX[d.kind]} (${d.kind}, message ${d.len} chars)`
      : `The site's ${BOX[d.kind]} asks for typed text: left for the user (${d.kind}, message ${d.len} chars)`,
  }));
}

/** The explorer's one-shot note after an act whose boxes FINORCH answered (so it does not look for a missing click). */
export function dialogExplorerNote(dialogs: readonly SiteDialog[] | undefined): string | undefined {
  const ok = (dialogs ?? []).filter((d) => d.by === "finorca");
  if (!ok.length) return undefined;
  const kinds = [...new Set(ok.map((d) => BOX[d.kind]))].join(" and ");
  return `After your last act the site showed its own ${kinds}; FINORCH already pressed OK on it. Do not look for it on the page; go on from the page as it is now.`;
}

/** A prompt was left open for the user (the act's result failed with `dialog`, or an approved press opened it). */
export const promptLeft = (dialogs: readonly SiteDialog[] | undefined): boolean => (dialogs ?? []).some((d) => d.by === "user");

/** The hand-off step's intent (≤ 120 chars, plain words, no value). */
export const PROMPT_INTENT = "answer the site's own question box (type the answer and press OK)";

/** The chat lines of that hand-off (training: the your-turn card; replay: the pause reason). */
export const PROMPT_LINES = [
  "The site opened its own box that asks you to type an answer. I never type into it for you.",
  "Type the answer there and press OK.",
] as const;
export const PROMPT_PAUSE = `${PROMPT_LINES[0]} ${PROMPT_LINES[1]} Then press resume.`;
