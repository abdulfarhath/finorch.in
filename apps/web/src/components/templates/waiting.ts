/**
 * M9 H5: words for a run that waits for the user, built from the hand-off card's words (handoff.ts). A separate file:
 * handoff.ts is copied as is into the extension (apps/extension/src/handoff-words.ts, checked equal by a test).
 */
import { handoffWords } from "./handoff";

/**
 * M9 H5 (owner, 6 Dec: the panel said "Step 3 of about 10" while the run waited for a value): what a waiting run
 * waits for, from the same words as the hand-off card: "a value" (the order box answers it), the gate's action
 * ("press Send on WhatsApp", "sign in to WhatsApp"), "check the fields" (field review), else "a step". Never a value.
 */
export function waitingWhat(p: { ask?: boolean; gate?: string | null; site?: string | null; review?: boolean }): string {
  if (p.ask) return "a value";
  if (p.review) return "check the fields";
  if (!p.gate || p.gate === "OTHER") return "a step";
  const line = handoffWords(p.gate, p.site).line.replace(/,? (in the tab, )?then press the button\.$/, "").replace(/ in the tab$/, "");
  return line === handoffWords("OTHER", p.site).line ? "a step" : line.charAt(0).toLowerCase() + line.slice(1);
}
