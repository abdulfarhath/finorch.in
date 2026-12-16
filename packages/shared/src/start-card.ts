/**
 * D-startcard1: the chat-start card (credits plan, "Chat-start card"). Once the brain has understood a browser task and before
 * its run starts, code decides where it runs: the user's own Chrome (the extension, "local") or the FINORCH live browser
 * ("server"). Pure: the facts come in, the decision goes out (the app reads the facts and posts the card or the line).
 *
 *   setting "ask" (or none), live browser set up   the card "How should I do this?" with both places (and their credits)
 *   setting "local" / "server"                     no card: one line says where it runs and how to change it
 *   Chrome not connected                           the card picks the live browser first and says why
 *   live browser not set up                        only the user's Chrome: no card (a line when the user chose a place)
 *   balance too low for a place                    that place is off and the other one (if it fits) is picked
 *   a DSC (signing token) task                     only the user's Chrome: the token is on the user's computer
 * A run never starts at a place whose hold the balance does not cover from here: when neither place fits, the decision is
 * the user's Chrome with no card, and the meter's own refusal (NO_CREDITS, plain words) is what the user reads.
 */
import { canStart, type Estimate, type RunWhere } from "./credits.ts";
import { START_CARD_TERMS } from "./terms.ts";

export type DefaultWhere = "ask" | RunWhere;

/** What one place would cost: the estimate (low / likely / high, basis) and the hold the meter would take at start. */
export type PlaceQuote = Pick<Estimate, "low" | "likely" | "high" | "basis"> & { hold: number };

export type StartFacts = {
  /** users.settings.defaultWhere ("ask" when absent). */
  defaultWhere: DefaultWhere;
  /** The user saved a choice in Settings > Tasks (false: never chosen, the setting is the default "ask"). */
  chosen: boolean;
  /** The user's own Chrome is connected (a paired extension seen lately). */
  extension: boolean;
  /** The FINORCH live browser is set up on this server (a launcher or the shared host). */
  live: boolean;
  /** The task needs the user's DSC token (a saved step signs with it, or the order says so). */
  dsc: boolean;
  /** Credits on: the balance and each place's quote. null = credits off (the same choice, no numbers). */
  credits: null | { balance: number; local: PlaceQuote; server: PlaceQuote };
};

export type StartLine = "default" | "no_live" | "dsc";
export type StartChoice = { where: RunWhere; fits: boolean; quote?: PlaceQuote };
export type StartDecision =
  | { kind: "card"; choices: StartChoice[]; pick: RunWhere; why: "no_extension" | "low_balance" | null; balance?: number }
  | { kind: "go"; where: RunWhere; line: StartLine | null };

/** Does the balance cover this place's hold (always, with credits off)? */
export const placeFits = (f: StartFacts, w: RunWhere): boolean => !f.credits || canStart(f.credits.balance, f.credits[w].hold);

const other = (w: RunWhere): RunWhere => (w === "local" ? "server" : "local");

/** The card with both places; `want` is picked first unless it does not fit and the other one does. */
function card(f: StartFacts, want: RunWhere, why: "no_extension" | null): StartDecision {
  const choices: StartChoice[] = (["local", "server"] as const).map((w) => ({ where: w, fits: placeFits(f, w), ...(f.credits ? { quote: f.credits[w] } : {}) }));
  const pick = placeFits(f, want) ? want : other(want);
  // A place drawn off is always said (the other place is the one picked, and it fits: `card` is only made when one fits).
  return { kind: "card", choices, pick, why: choices.some((c) => !c.fits) ? "low_balance" : why, ...(f.credits ? { balance: f.credits.balance } : {}) };
}

/** Where this task runs, and whether the user is asked (the card) or told (one line, or nothing). */
export function decideStart(f: StartFacts): StartDecision {
  // No live browser on this server: the user's Chrome. A user who chose "local" hears where it runs; one who chose the live
  // browser or "ask" hears why it is not offered; the default "ask" nobody chose is the old world: nothing new is said.
  if (!f.live) return { kind: "go", where: "local", line: f.defaultWhere === "local" ? "default" : f.defaultWhere === "server" || f.chosen ? "no_live" : null };
  // A DSC token sits on the user's own computer: the live browser cannot sign with it.
  if (f.dsc) return { kind: "go", where: "local", line: "dsc" };
  const both = placeFits(f, "local") || placeFits(f, "server");
  if (f.defaultWhere === "local") return { kind: "go", where: "local", line: "default" };
  if (f.defaultWhere === "server") {
    if (placeFits(f, "server") || !both) return { kind: "go", where: "server", line: "default" };
    return card(f, "server", null); // the live browser does not fit, the user's Chrome does: offer it
  }
  if (!both) return { kind: "go", where: "local", line: null }; // neither fits: the meter refuses in plain words
  return f.extension ? card(f, "local", null) : card(f, "server", "no_extension");
}

/**
 * D-startcard4: where a start goes when nobody can answer the card (an API run, a list's first row run). The saved "Where tasks
 * run" choice when it is a place (the live browser only when it is set up, its hold fits and the task has no DSC step; else the
 * user's Chrome when that fits); "ask" or none = the user's Chrome. Neither place fits: the saved place, and the meter refuses.
 */
export function placeWithoutAsking(f: StartFacts): RunWhere {
  const d = decideStart({ ...f, defaultWhere: f.defaultWhere === "ask" ? "local" : f.defaultWhere });
  return d.kind === "card" ? d.pick : d.where;
}

/** The quote's words: one number when the past runs agree, a range when unsure (never under the likely cost). */
export function quoteText(q: Pick<PlaceQuote, "low" | "likely" | "high" | "basis">): string {
  const sure = q.basis === "history" && q.high <= Math.ceil(q.likely * 1.25);
  if (sure || q.low >= q.high) return START_CARD_TERMS.quote(q.likely, q.likely);
  return START_CARD_TERMS.quote(Math.min(q.low, q.likely), Math.max(q.high, q.likely));
}

/** A choice's button label (<= 40 characters). */
export function choiceLabel(c: StartChoice): string {
  const cost = c.quote ? quoteText(c.quote) : undefined;
  const t = c.where === "local" ? START_CARD_TERMS.myChrome(cost) : START_CARD_TERMS.live(cost);
  return t.length <= 40 ? t : (c.where === "local" ? START_CARD_TERMS.myChrome() : START_CARD_TERMS.live());
}

/** The card's words under the question: why one place is picked first, and the balance. */
export function cardNote(d: Extract<StartDecision, { kind: "card" }>): string {
  const why = d.why === "no_extension" ? START_CARD_TERMS.noExtension
    : d.why === "low_balance" ? START_CARD_TERMS.lowBalance(other(d.pick)) : null;
  return [why, d.balance !== undefined ? START_CARD_TERMS.balance(d.balance) : null].filter(Boolean).join(" ");
}

/** The one line said instead of the card. */
export function lineText(line: StartLine, where: RunWhere): string {
  return line === "default" ? START_CARD_TERMS.lineDefault(where) : line === "dsc" ? START_CARD_TERMS.lineDsc : START_CARD_TERMS.lineNoLive;
}

/** Words of an order that name the DSC signing token (a new task has no saved steps to read yet). */
export function orderNeedsDsc(order: string): boolean {
  return /\bdsc\b|\bdigital(?:ly)?\s+sign(?:ature|ed|ing)?\b|\bclass\s*3\s+(?:token|certificate)\b/i.test(order);
}

/** D-startcard3: what a short typed answer says while the card waits: a place, stop, or nothing (the words go to the brain). */
export type TypedPlace = RunWhere | "stop";

const plainWords = (t: string): string =>
  t.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ").trim().replace(/[\s.!]+$/, "").replace(/,? please$/, "").trim();

/**
 * The typed answer to the card, or null. Checked whole (a longer message is never read as a choice): the card's own button labels
 * (`buttons`, the labels as drawn, costs included), then the words of START_CARD_TERMS.typed after a leading "use" / "the" / "in"
 * / "run in" is taken off. Any letter case; a closing full stop, "!" or "please" is ignored.
 */
export function typedPlace(text: string, buttons: readonly { label: string; where: RunWhere }[] = []): TypedPlace | null {
  const t = plainWords(text);
  if (!t || t.length > 60) return null;
  const label = buttons.find((b) => plainWords(b.label) === t);
  if (label) return label.where;
  if ((START_CARD_TERMS.typed.stop as readonly string[]).includes(t)) return "stop";
  const core = t.replace(/^(?:(?:run|do it|do this)\s+)?(?:(?:use|in|on|with)\s+)?(?:the\s+)?/, "").trim();
  if ((START_CARD_TERMS.typed.local as readonly string[]).includes(core)) return "local";
  if ((START_CARD_TERMS.typed.server as readonly string[]).includes(core)) return "server";
  return null;
}
