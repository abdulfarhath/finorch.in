// Run 4 (15 Dec, live YouTube from the CI machine): the watch page showed "Sign in to confirm you’re not a bot" and the run
// handed the user "Do the next step in the YouTube tab". A bot wall is the site refusing automated browsing: FINORCH says so
// plainly and stops; it never works a bot check or goes round one (a CAPTCHA control stays the CAPTCHA gate, the user's).
// Value-blind: free page text leaves the browser as a hash only (core.ts keep), so the known wall sentences are matched by
// their hash in `text_hashes`, and by words on a kept label (a heading, an error, static text).
import { textHash, type Snapshot } from "./core.ts";

/** What the run tells the user the page asked (our own words, never the page's text). */
export type BotWall = "not_a_bot" | "unusual_traffic" | "verify_human" | "access_denied";

/** Exact wall sentences as sites print them (both apostrophes), matched by hash on free text. */
const WALL_SENTENCES: readonly [string, BotWall][] = [
  ...["Sign in to confirm you’re not a bot", "Sign in to confirm you're not a bot", "Sign in to confirm that you’re not a bot",
    "Sign in to confirm that you're not a bot", "Confirm you’re not a bot", "Confirm you're not a bot", "Are you a robot?",
    "Press & Hold to confirm you are a human (and not a bot).", "Please confirm that you are not a robot"].map((s): [string, BotWall] => [s, "not_a_bot"]),
  ...["Our systems have detected unusual traffic from your computer network.", "Our systems have detected unusual traffic from your computer network",
    "Unusual traffic from your computer network"].map((s): [string, BotWall] => [s, "unusual_traffic"]),
  ...["Verify you are human by completing the action below.", "Verify you are human", "Please verify you are a human"].map((s): [string, BotWall] => [s, "verify_human"]),
  ...["Access to this page has been denied.", "Access to this page has been denied", "You have been blocked"].map((s): [string, BotWall] => [s, "access_denied"]),
];
const WALL_HASHES = new Map(WALL_SENTENCES.map(([s, k]) => [textHash(s), k]));

const WALL_WORDS: readonly [RegExp, BotWall][] = [
  [/\b(?:confirm|verify|prove) (?:that )?you(?:['’]re| are) not a (?:ro)?bot\b|\bare you a robot\b/i, "not_a_bot"],
  [/\bunusual traffic from your (?:computer )?network\b|\bautomated (?:queries|requests|traffic)\b/i, "unusual_traffic"],
  [/\b(?:verify|confirm) (?:that )?you(?:['’]re| are) (?:a )?human\b/i, "verify_human"],
  [/\baccess to this page has been denied\b|\byou have been blocked\b/i, "access_denied"],
];
/** A kept label longer than this is page content (an article about bots), not the wall's own sentence. */
const WALL_LABEL_MAX = 120;

/** The bot wall this page shows, or undefined. Only headings, errors and static text count (never a link or a control). */
export function botWallOf(snap: Pick<Snapshot, "els" | "text_hashes">): BotWall | undefined {
  for (const h of snap.text_hashes ?? []) {
    const k = WALL_HASHES.get(h);
    if (k) return k;
  }
  for (const e of snap.els) {
    if ((e.role !== "heading" && e.role !== "text" && e.role !== "error") || !e.label || e.label.length > WALL_LABEL_MAX) continue;
    const hit = WALL_WORDS.find(([re]) => re.test(e.label!));
    if (hit) return hit[1];
  }
  return undefined;
}

/** Plain words for the user: what the site does, that FINORCH does not get past it. `site` is a host name. */
export function botWallMessage(site: string, wall: BotWall): string {
  const said = wall === "not_a_bot" ? "it asks to confirm you are not a bot"
    : wall === "unusual_traffic" ? "it reports unusual traffic from this computer"
    : wall === "verify_human" ? "it asks to verify you are human"
    : "it denies access to this browser";
  return `${site} is blocking automated browsing: ${said}. FINORCH never tries to get past a bot check, so this run stopped here.`;
}
