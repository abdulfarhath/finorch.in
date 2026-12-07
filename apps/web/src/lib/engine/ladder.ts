/**
 * CORE3-A2 (plan row 3): the retry ladder. A failed act or a STUCK answer goes down these rungs IN CODE before any
 * human step; the human is only for a real gate (login, code, captcha, payment, DSC, a Send / Submit that needs Yes)
 * or when every rung is used.
 *
 *   click that did nothing:  look again (the snapshot after the act is already fresh) -> other way to press the same
 *                            element -> the same role + label elsewhere -> re-ask the large model (full table, the
 *                            failure fact) -> human
 *   STUCK:                   look again + re-ask once (with a note that several fitting elements are not a reason to
 *                            stop) -> human
 *
 * Pure: the decision takes the snapshot and the ladder state; training.ts sends the act it names. Structure only
 * (roles, flags, ids, labels as page data); no word list decides anything. Value-blind: a rung names a value by its
 * session name, never by the value (R2).
 */
import type { SnapEl, Snapshot } from "@orchesh/snapshot";
import type { ExploreAct } from "./explore-schema";

export type LadderState = { key: string; used: string[]; tried: number[]; kind: "click" | "stuck" };

export type Rung =
  | { do: "act"; rung: "other_way" | "elsewhere"; act: ExploreAct; tried: number }
  | { do: "reask"; note: string }
  | { do: "human" };

/** The element a failed click was on, as the snapshot it ran on showed it (page data, no value). */
export interface Failed {
  id: number;
  role: string;
  label?: string;
  /** The failed element is a search control (SnapEl.search). */
  search?: boolean;
}

export const ladderKey = (sig: string, f?: { role: string; label?: string }) => `${sig}|${f ? `${f.role}:${f.label ?? ""}` : "stuck"}`;

/** The search box of a page: the one `search` text field (never secret), preferring an empty one. */
export function searchBox(snap: Snapshot): SnapEl | undefined {
  const boxes = snap.els.filter((e) => e.search === true && !e.secret && (e.role === "textbox" || e.role === "combobox"));
  return boxes.length === 1 ? boxes[0] : boxes.find((b) => b.state !== "filled") ?? boxes[0];
}

/** Other elements with the same role and label as the failed one (not secret, not already pressed), page order. */
export function sameElsewhere(snap: Snapshot, f: Failed, tried: readonly number[]): SnapEl[] {
  if (f.label === undefined) return [];
  return snap.els.filter((e) => e.id !== f.id && e.role === f.role && e.label === f.label && !e.secret && !tried.includes(e.id));
}

/**
 * The next rung for a failed CLICK. `searchValue`: the value NAME code typed into the search box earlier in this run
 * (from a saved TYPE step), so "the other way to press search" = type it again and press Enter.
 */
export function nextClickRung(i: { snap: Snapshot; state: LadderState; failed: Failed; searchValue?: string; note: string }): Rung {
  const { snap, state, failed } = i;
  if (!state.used.includes("other_way")) {
    const box = failed.search ? searchBox(snap) : undefined;
    if (box && i.searchValue) {
      return { do: "act", rung: "other_way", tried: failed.id, act: { op: "TYPE", target_id: box.id, value: i.searchValue, reason: "search with the Enter key" } };
    }
  }
  const more = sameElsewhere(snap, failed, state.tried);
  if (more.length && state.used.filter((u) => u === "elsewhere").length < 2) {
    return { do: "act", rung: "elsewhere", tried: more[0]!.id, act: { op: "CLICK", target_id: more[0]!.id, reason: "press the same button elsewhere" } };
  }
  if (!state.used.includes("reask")) return { do: "reask", note: i.note };
  return { do: "human" };
}

/**
 * Button rows (chat / record rows: the things a person or record is opened by) of the (masked) page that carry only the "[starts with session.x]" tag, no exact "[session.x]" one. Two or more
 * of them is the contact choice ("Ram" matches "Ramesh" and "Ramya"): the user picks, no re-ask (D-rev9(4)). The tags are
 * code's own markers in the label, not words of the page. Links are left out: a list of videos or products is
 * picked by place ("first result") even when its titles start with the search.
 */
export function startsWithOnlyRows(masked: Snapshot): number {
  return masked.els.filter((e) => e.role === "button" && e.label !== undefined && /\[starts with session\.[a-z0-9_]+\]/.test(e.label) && !e.label.includes("[session.")).length;
}

/** STUCK: one more look + re-ask, then the human. */
export function nextStuckRung(state: LadderState | undefined): "look_and_reask" | "human" {
  return state && state.used.includes("look") ? "human" : "look_and_reask";
}

/** The note the model gets on the re-ask after a STUCK (page facts; no list of words). */
export const STUCK_REASK_NOTE = "You answered STUCK, but several results fitting a list goal (videos, products, plain rows) is not a reason to stop. "
  + "Look at the page table again: pick the FIRST visible result that matches the goal (name it \"first result\" in reason) and act. "
  + "Answer STUCK if no element fits, or if the choice is a person or record named by the user.";

/** The note for a re-ask after a failed click: what failed, and that code already tried other ways. */
export const reaskNote = (intent: string, why: string) =>
  `"${intent.slice(0, 60)}" did not work (${why}). Code already pressed it another way and tried the same button elsewhere. Look at the whole page table and choose a different way to reach the goal.`.slice(0, 300);
