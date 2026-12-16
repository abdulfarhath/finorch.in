/**
 * Live run 7 (order-form-submit, D-pop7c): a form was sent while choices the order named ("medium, bacon") were not ticked; the
 * JSON echo the site sends back is value-blind to the final check, so it could not see the miss. Code compares the order's
 * words with the form's radio / checkbox labels BEFORE Submit is pressed: an option the order names as a whole word that is
 * not chosen yet sends the explorer back once ("choose X first"). Labels are static page text (the explorer's table shows
 * them); no value is read. Pure.
 */
import type { Snapshot } from "@orchesh/snapshot";

const norm = (s: string) => s.toLowerCase().replace(/\[session\.[a-z0-9_]+\]/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Radio / checkbox labels of `snap` that the order names (whole words) and that are not chosen. At most 5, page order. */
export function unchosenOrderChoices(goal: string, snap: Snapshot): string[] {
  const order = ` ${norm(goal)} `;
  const out: string[] = [];
  for (const e of snap.els) {
    if ((e.role !== "radio" && e.role !== "checkbox") || e.secret || !e.label || e.state === "filled" || e.state === "disabled") continue;
    const l = norm(e.label);
    if (l.length < 3 || l.length > 40 || /^(?:yes|no|ok|other|none|all|any)$/.test(l)) continue;
    if (order.includes(` ${l} `) && !out.includes(e.label)) out.push(e.label);
    if (out.length >= 5) break;
  }
  return out;
}

/** The explorer's note when Submit was pressed before the order's own choices were made. */
export const ORDER_CHOICES_NOTE = (intent: string, labels: readonly string[]) =>
  `"${intent.slice(0, 60)}": not pressed yet. The order names ${labels.map((l) => `"${l.replace(/"/g, " ").slice(0, 40)}"`).join(", ")}, and the form does not have ${labels.length === 1 ? "it" : "them"} chosen. CLICK each of these options first, then press Submit.`.slice(0, 300);
