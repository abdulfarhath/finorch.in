/**
 * D-fastA (option A): before code acts on the explorer's own act, the element index it chose must be a real, usable node of
 * THIS page's table. The table only lists nodes that are shown (the snapshot drops hidden ones), so "real" = the id is in
 * the snapshot; "usable" = it is not disabled, and a TYPE goes into a box (a textbox or a combobox), never onto a button or
 * text. A bad index is not acted on: the explorer is asked again once (training.ts), never the page guessed by code.
 *
 * Structure only: ids, roles and states (R3). No label text and no value is read here (R2).
 */
import type { Snapshot } from "@orchesh/snapshot";

/** The ops that act on `target_id` (and DRAG also on `to_id`). */
const TARGET_OPS = new Set(["CLICK", "TYPE", "SELECT", "CHOOSE", "UPLOAD", "DRAG"]);
/** TYPE goes only into these roles (textarea and contenteditable are `textbox` in the snapshot). */
const TYPE_ROLES = new Set(["textbox", "combobox"]);

export interface IndexAct { op: string; target_id?: number | undefined; to_id?: number | undefined }

/** Why the act's index is bad, as a short note for the explorer's re-ask; undefined = the index is fine (or the op has none). */
export function badIndex(snap: Pick<Snapshot, "els">, act: IndexAct): string | undefined {
  if (!TARGET_OPS.has(act.op)) return undefined;
  if (act.target_id === undefined) return `${act.op} names no element id`;
  const el = snap.els.find((e) => e.id === act.target_id);
  if (!el) return `element ${act.target_id} is not in the current table`;
  if (el.state === "disabled") return `element ${act.target_id} is disabled`;
  if (act.op === "TYPE" && !TYPE_ROLES.has(el.role)) return `element ${act.target_id} is a ${el.role}, not a box that takes typing`;
  if (act.op === "DRAG") {
    if (act.to_id === undefined) return "DRAG names no drop element";
    if (!snap.els.some((e) => e.id === act.to_id)) return `element ${act.to_id} (where to drop) is not in the current table`;
  }
  return undefined;
}

/** The note the one re-ask carries: what was wrong and what to do. Ids only, never page text. */
export const badIndexNote = (intent: string, why: string): string =>
  `"${intent}": not done, ${why}. Pick an id from the current table that fits (a box for TYPE, an enabled control for a click).`.slice(0, 300);
