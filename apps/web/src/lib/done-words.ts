/**
 * M8 F4 (owner, 6 Dec 2026: he typed "did it" and the chat took it as a hint): a short chat message that only says
 * "I did the step" is the same as pressing the main button of the card the run waits on. Pure (no DB, no AI), so
 * root `tsx --test` runs it. Only whole short phrases from the list count: a longer instruction ("done, now click
 * send") is never taken as done, it stays a hint or a turn.
 */

/** At most this many words. "ok i did it" = 4. */
export const DONE_MAX_WORDS = 4;

/** The phrases, after normalising (lower case, punctuation and emoji removed, one space between words). */
const DONE_PHRASES: ReadonlySet<string> = new Set([
  "done", "did it", "i did it", "ok done", "okay done", "done it", "opened it", "i opened it", "clicked it", "i clicked it",
  // Review 6 Dec: not "ok", "okay", "finished", "i am done", "i'm done": those are also "I read it" or "I give up".
  "finished it", "yes done", "all done", "its done", "it's done",
  "ok i did it", "done thanks", "done now", "i have done it", "i've done it", "ive done it",
  // D-152: the final step of a site ("check, then you press Send / Submit").
  "sent", "sent it", "i sent it", "pressed send", "i pressed send", "clicked send", "i clicked send", "i have sent it",
  "submitted", "i submitted", "i submitted it", "i have submitted",
]);

/** Lower case, curly quotes made straight, every other mark (.,!?… emoji) removed, spaces collapsed. */
export function normaliseDone(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[^\p{L}\p{N}'\s]/gu, " ")
    .replace(/(^|\s)'+|'+(?=\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when the whole message means "I did the step" ("done", "did it", "ok done!"). Never for 5+ words. */
export function isDoneWords(text: string): boolean {
  if (text.length > 60) return false;
  const n = normaliseDone(text);
  if (!n || n.split(" ").length > DONE_MAX_WORDS) return false;
  return DONE_PHRASES.has(n);
}
