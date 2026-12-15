// Panel spec 4: a Send to another person waits on the DRAFT card in the FINORCH chat (To, subject, the full editable body).
// Only that card's Send sends it, with the user's edits. The side panel shows where the draft is and has no send button:
// a press here (or a typed "yes", a chip, a reaction) never sends a message.
import { siteName } from "./handoff-words.ts";

export type DraftGateWords = { line: string; button?: undefined };

/** The panel's words while a draft card waits. No button: the panel never sends. */
export function draftGateWords(site: string | null | undefined): DraftGateWords {
  const s = siteName(site);
  return { line: `Your message for ${s} is on the card in the FINORCH chat. Check it there and press its Send. Only that button sends it, with your edits.` };
}
