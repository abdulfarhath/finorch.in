/**
 * M8 F3 (owner, 6 Dec 2026: he opened the chat by hand, pressed "done" and was refused with "orchesh has not seen
 * your step yet"): "done" always works. When the recorder saw no step, the page before the hand-off is compared with
 * the page now. Changed: the step is saved as "you did: <intent>" with the human marker; not changed: one question
 * "Continue anyway?". Pure (no DB, no network), so root `tsx --test` runs it. Never holds a value or a label text:
 * the page mark keeps the signature, the path, the element count and short hashes of (role, label).
 *
 * Recipe steps are "gate" xor "op + target + expect" (prompts/schemas/recipe.schema.json, used as it is), so a step
 * with no target cannot be saved. The step is saved with the marker role `human` instead: replay (engine/loop.ts)
 * does not resolve it and hands it to the user, like any step it cannot act on.
 */
import type { RecipeStep } from "@orchesh/shared";
import { textHash, type Snapshot } from "@orchesh/snapshot";

/** The marker role of a step the user did that has no recorded target. Never a snapshot role. */
export const HUMAN_ROLE = "human";
/** At most this many element keys in a page mark (loop_state stays small). */
export const MARK_KEYS_MAX = 300;
/** The one question when the page did not change. Buttons [yes] [no]. */
export const NO_CHANGE_WORDS = "I see no change on the page. Continue anyway?";
/** The saved intent when the stuck intent cannot be kept. */
const UNKNOWN_STEP = "the step I could not do";

/** The page as it was when the hand-off started. Hashes and counts only. */
export type PageMark = { sig: string; path: string; count: number; keys: string[] };

const elKey = (e: { role: string; label?: string; shape?: { len: number } }) =>
  textHash(`${e.role}|${e.label ?? (e.shape ? `#${e.shape.len}` : "")}`).slice(0, 8);

export function pageMark(s: Snapshot): PageMark {
  const keys = [...new Set(s.els.map(elKey))].slice(0, MARK_KEYS_MAX);
  return { sig: s.page_sig, path: s.url_path, count: s.els.length, keys };
}

/**
 * True when the page now differs from the mark: another signature or path, another element count, or an element
 * that was not there. No mark (the server had no page when the hand-off started): true, nothing can show "no change".
 */
// shortcut: any change of the value-blind page counts, also one the site made by itself (a new chat message) — upgrade: compare only the area of the stuck step, or ignore changes seen while the user did nothing
export function pageChanged(before: PageMark | undefined, after: Snapshot): boolean {
  if (!before) return true;
  if (before.sig !== after.page_sig || before.path !== after.url_path || before.count !== after.els.length) return true;
  // A full mark (MARK_KEYS_MAX) does not list every element: only the signature, path and count are compared then.
  if (before.keys.length >= MARK_KEYS_MAX) return false;
  const had = new Set(before.keys);
  return after.els.some((e) => !had.has(elKey(e)));
}

/** The intent to save: the stuck intent, unless a run of its words is a session value (R2). */
export function doneIntent(intent: string | undefined, hasValue: (text: string) => boolean): string {
  const t = (intent ?? "").replace(/\s+/g, " ").trim();
  return !t || hasValue(t) ? UNKNOWN_STEP : t;
}

/** The saved step: "you did: <intent>", marker target, `next_page` when the page moved on. */
export function humanDoneStep(s: { id: string; intent: string; page: string; after?: Snapshot }): RecipeStep {
  const intent = `you did: ${s.intent.replace(/\s+/g, " ").trim() || UNKNOWN_STEP}`.slice(0, 80);
  return {
    id: s.id, intent, page: s.page,
    target: { role: HUMAN_ROLE, label: [intent] },
    op: "CLICK",
    expect: s.after && s.after.page_sig !== s.page ? { next_page: s.after.page_sig } : {},
    gate: null, by: "you",
  };
}

/** A step saved by `humanDoneStep`: replay hands it to the user (it has no target to act on). */
export const isHumanDoneStep = (s: Pick<RecipeStep, "by" | "target">): boolean => s.by === "you" && s.target?.role === HUMAN_ROLE;
