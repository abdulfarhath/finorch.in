// Run 4 (15 Dec, live: a video site from the CI machine): the watch page showed "Sign in to confirm you’re not a bot" and the run
// handed the user "Do the next step in the <site> tab". A bot wall is the site refusing automated browsing: FINORCH says so
// plainly and stops; it never works a bot check or goes round one (a CAPTCHA control stays the CAPTCHA gate, the user's).
// Value-blind: free page text leaves the browser as a hash only (core.ts keep), so the known wall sentences are matched by
// their hash in `text_hashes`, and by words on a kept label (a heading, an error, static text).
import { textHash, type Snapshot } from "./core.ts";

/** What the run tells the user the page asked (our own words, never the page's text). */
export type BotWall = "not_a_bot" | "unusual_traffic" | "verify_human" | "access_denied" | "verifying";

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
    : wall === "verifying" ? "it keeps this browser on its \"your request is being verified\" page and never lets it in"
    : "it denies access to this browser";
  return `${site} is blocking automated browsing: ${said}. FINORCH never tries to get past a bot check, so this run stopped here.`;
}

/**
 * Live run 8 (shop-contact-l1/l4): the case just before (shop-search) stopped at the site's bot check; the next run's start page
 * then never loaded in the run tab, and the run said "A safety rule stopped me". When the same site walled this browser a short
 * while ago (training.ts recentWall), its page that does not load is said plainly as the same refusal: both facts, no guess.
 */
export function botWallAgainMessage(site: string): string {
  return `${site} is blocking automated browsing: it showed this browser a bot check a short while ago, and now its page does not load in the run tab. FINORCH never tries to get past a bot check, so this run stopped here.`;
}

// Live run 7 (shop-search-l1, a shop site from the CI machine): the site answered with an anti-bot interstitial, "Please
// wait while your request is being verified..." and nothing else, for the whole ~40 s load wait; the run then said "I can't read
// this page yet. Open or reload it in the site tab", as if the page were slow. Such a page may pass by itself in a few seconds
// (it is a check the site runs on the browser), so it is no wall at once: only a page that still shows it, with no control at
// all, after the run's load looks (guard.ts VERIFY_WAITS) is the site refusing this browser. Value-blind like botWallOf.
const VERIFYING_SENTENCES = [
  "Please wait while your request is being verified...", "Please wait while your request is being verified…", "Please wait while your request is being verified",
  "Please wait while your request is being verified.", "Checking your browser before accessing", "Checking if the site connection is secure",
  "Verifying you are human. This may take a few seconds.", "Just a moment...", "Just a moment…",
];
const VERIFYING_HASHES = new Set(VERIFYING_SENTENCES.map(textHash));
const VERIFYING_WORDS = /\byour request is being verified\b|\bchecking (?:your browser before accessing|if the site connection is secure)\b|\bverifying you are human\b/i;

/** The page is a bot check's "please wait, verifying" interstitial: one of its sentences and NO control at all. */
export function verifyingPageOf(snap: Pick<Snapshot, "els" | "text_hashes">): boolean {
  if (snap.els.some((e) => e.role !== "heading" && e.role !== "text" && e.role !== "error")) return false;
  if ((snap.text_hashes ?? []).some((h) => VERIFYING_HASHES.has(h))) return true;
  return snap.els.some((e) => !!e.label && e.label.length <= WALL_LABEL_MAX && VERIFYING_WORDS.test(e.label));
}

// Live run 5 (article-edit, CI machine): an encyclopedia site showed "View source" with a locked box and "This IP address range has been
// globally blocked"; FINORCH said only "the edit box is locked" and handed the user a step the site would refuse them too.
// The site refusing to let this browser edit is said in plain words. Value-blind like botWallOf: free text by hash only, kept
// labels by words; a block named only in content (an article about blocks) counts only beside a locked edit box.

/** Why the site does not let this browser edit: its network address is blocked, or the page says there is no permission. */
export type EditBlock = "blocked" | "no_permission";

const EDIT_SENTENCES: readonly [string, EditBlock][] = [
  ...["You do not have permission to edit this page, for the following reason:", "You do not have permission to edit this page, for the following reasons:",
    "You do not have permission to edit this page."].map((s): [string, EditBlock] => [s, "no_permission"]),
  ...["This IP address range has been globally blocked.", "This IP address has been globally blocked.", "This IP address range has been blocked.",
    "This IP address has been blocked.", "Your IP address has been blocked from editing."].map((s): [string, EditBlock] => [s, "blocked"]),
];
const EDIT_HASHES = new Map(EDIT_SENTENCES.map(([s, k]) => [textHash(s), k]));
const EDIT_WORDS: readonly [RegExp, EditBlock][] = [
  [/\b(?:ip address|ip range|address range|this address|your address)\b[^.]{0,40}\b(?:has been|is|was) (?:globally |temporarily |indefinitely |partially )?blocked\b|\bblocked from editing\b|\bblock affects editing\b/i, "blocked"],
  [/\byou do not have permission to edit\b|\byou don['’]t have permission to edit\b/i, "no_permission"],
];
/** A link that names the block ("globally blocked": an encyclopedia site's link to its block policy). Short: never an article's link. */
const BLOCK_LINK = /^(?:globally |temporarily )?blocked$/i;

/**
 * The edit block this page shows, or undefined. It needs the page's own refusal sentence ("You do not have permission to
 * edit this page"), or a locked edit box (state disabled) on a "View source" page or beside a block sentence.
 * `siteBlocked`: D-sites, the block sentences only the tab's own site prints (its site note's `blockPhrases.edit`).
 */
export function editBlockOf(snap: Pick<Snapshot, "els" | "text_hashes">, siteBlocked: readonly string[] = []): EditBlock | undefined {
  const said = new Set<EditBlock>();
  const own = new Set(siteBlocked.map(textHash));
  for (const h of snap.text_hashes ?? []) {
    const k = EDIT_HASHES.get(h) ?? (own.has(h) ? "blocked" : undefined);
    if (k) said.add(k);
  }
  for (const e of snap.els) {
    if (!e.label) continue;
    if (e.role === "link" && BLOCK_LINK.test(e.label.trim())) said.add("blocked");
    if ((e.role !== "heading" && e.role !== "text" && e.role !== "error") || e.label.length > WALL_LABEL_MAX) continue;
    for (const [re, k] of EDIT_WORDS) if (re.test(e.label)) said.add(k);
  }
  const locked = snap.els.some((e) => e.role === "textbox" && e.state === "disabled");
  const viewSource = snap.els.some((e) => e.role === "heading" && !!e.label && /^view source\b/i.test(e.label.trim()));
  const refused = said.has("no_permission") || (locked && (viewSource || said.has("blocked")));
  if (!refused) return undefined;
  return said.has("blocked") ? "blocked" : "no_permission";
}

/** Plain words for the user: the site does not let this browser edit, and why the page says so. `site` is a host name. */
export function editBlockMessage(site: string, block: EditBlock): string {
  const said = block === "blocked" ? "the page says this network address is blocked from editing"
    : "the page says this browser has no permission to edit it";
  return `${site} does not let this browser edit here: ${said}. FINORCH cannot type in a locked edit box, so this run stopped here.`;
}

// Live runs 5 and 6 (shop-shoes): the site answered this browser with its own bare error page ("Oops! Something went
// wrong" / "Please contact your administrator", no control at all). Whatever HTTP status it came with, that page is the
// site's answer, not a page still loading. Value-blind like botWallOf: free text by hash, kept labels (a heading) by words.
const ERROR_PAGE_SENTENCES = [
  "Oops! Something went wrong", "Oops! Something went wrong.", "Oops, something went wrong", "Oops, something went wrong.",
  "Something went wrong", "Something went wrong.", "Please contact your administrator", "Please contact your administrator.",
];
const ERROR_PAGE_HASHES = new Set(ERROR_PAGE_SENTENCES.map(textHash));
const ERROR_PAGE_WORDS = /^(?:oops[!,.]?\s+)?something went wrong[.!]?$|^please contact your (?:site )?administrator\.?$/i;

/**
 * The page is a site's bare error page: one of its known error sentences and NO control at all (a page with a field, a
 * button or a link is acted on as usual: a site's "something went wrong" banner above its content is no error page).
 */
export function siteErrorPageOf(snap: Pick<Snapshot, "els" | "text_hashes">): boolean {
  if (snap.els.some((e) => e.role !== "heading" && e.role !== "text" && e.role !== "error")) return false;
  if ((snap.text_hashes ?? []).some((h) => ERROR_PAGE_HASHES.has(h))) return true;
  return snap.els.some((e) => !!e.label && e.label.length <= WALL_LABEL_MAX && ERROR_PAGE_WORDS.test(e.label.trim()));
}

// Live run 8 (video-play-l2, a video site from the CI machine): the plain result of the asked song opened on a watch page that said "Video
// unavailable / This content isn't available", and every video the site then moved on to (its Mix, 60 videos) said the same: the
// site does not play videos to this browser. The run went back, searched and clicked again for 8 minutes. Value-blind like
// botWallOf: the player's error sentences are matched by hash on free text, or as a short kept label.
const UNPLAYABLE_SENTENCES = [
  "Video unavailable", "This video is unavailable", "This video is unavailable.", "This content isn’t available.", "This content isn't available.",
  "This content isn’t available", "This content isn't available", "This video isn't available anymore", "This video isn’t available anymore",
];
const UNPLAYABLE_HASHES = new Set(UNPLAYABLE_SENTENCES.map((s) => textHash(s)));
/** A short label that starts with the player's own sentence (the alert reads "Video unavailable This content isn’t available."). */
const UNPLAYABLE_WORDS = /^(?:video unavailable|this video is unavailable|this content isn['’]t available|this video isn['’]t available anymore)\b/i;

/** True when the page's player says its video does not play (a video site's "Video unavailable"). Headings, errors and static text only. */
export function playbackRefusedOf(snap: Pick<Snapshot, "els" | "text_hashes">): boolean {
  if ((snap.text_hashes ?? []).some((h) => UNPLAYABLE_HASHES.has(h))) return true;
  return snap.els.some((e) => (e.role === "heading" || e.role === "text" || e.role === "error") && !!e.label && e.label.length <= WALL_LABEL_MAX && UNPLAYABLE_WORDS.test(e.label.trim()));
}

/** Plain words: the site does not play videos to this browser (after two different videos said so). `site` is a host name. */
export function playbackRefusedMessage(site: string): string {
  return `${site} does not play videos in this browser: each video it opened says it is unavailable. FINORCH cannot make the site play it, so this run stopped here. Open the video in your own browser.`;
}
