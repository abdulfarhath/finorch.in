/**
 * D-sites (owner, 16 Dec 2026): the site-notes registry. One file per site in this folder; this index lists them and
 * answers for ONE host: `siteNotesFor(host)` returns only the notes whose hosts match it, most specific first. Shared by
 * the app (server) and the extension, so both say the same site name and use the same Send / QR-login facts.
 */
import { siteKey } from "../same-site.ts";
import { amazonIn } from "./amazon-in.ts";
import { discord } from "./discord.ts";
import { gmail } from "./gmail.ts";
import { google } from "./google.ts";
import { gstPortal } from "./gst-portal.ts";
import { incometaxPortal } from "./incometax-portal.ts";
import { mcaPortal } from "./mca-portal.ts";
import { messenger } from "./messenger.ts";
import { msTeams } from "./ms-teams.ts";
import { outlook } from "./outlook.ts";
import { protonMail } from "./proton-mail.ts";
import { slack } from "./slack.ts";
import { telegram } from "./telegram.ts";
import type { SiteNote, SiteSearch } from "./types.ts";
import { whatsapp } from "./whatsapp.ts";
import { wikimedia } from "./wikimedia.ts";
import { yahooMail } from "./yahoo-mail.ts";
import { youtube } from "./youtube.ts";

export type { SiteNote, SiteSearch } from "./types.ts";
export { APP_NAME_ALIAS, APP_NAME_WORDS, MESSAGE_APP_VERBS, PHONE_APP_WORDS } from "./words.ts";

/** Every site note. Add a site: one new file here and one row in this list. */
export const SITE_NOTES: readonly SiteNote[] = [
  whatsapp, gmail, google, youtube, outlook, telegram, slack, messenger, discord, msTeams, yahooMail, protonMail,
  gstPortal, incometaxPortal, mcaPortal, amazonIn, wikimedia,
];

/** A host without port and trailing dot, lower case, one leading "www." removed (the shared siteKey, port cut). */
const bareHost = (host: string): string => siteKey(host).replace(/:\d+$/, "");

/** How closely a note covers `host`: the length of its matching host (longer = more specific), or 0 when none matches. */
function cover(note: SiteNote, host: string): number {
  let best = 0;
  for (const h of note.hosts) {
    const k = bareHost(h);
    if (k && (host === k || (note.subdomains !== false && host.endsWith(`.${k}`)))) best = Math.max(best, k.length);
  }
  return best;
}

/**
 * The notes of the site `host` is on, most specific first ("mail.<x>.com" before "<x>.com"), or [] (an unknown or empty
 * host). Only the notes of THIS host: another site's rows never reach a run on this one.
 */
export function siteNotesFor(host: string | null | undefined, notes: readonly SiteNote[] = SITE_NOTES): SiteNote[] {
  const h = bareHost(host ?? "");
  if (!h) return [];
  return notes.map((n) => [n, cover(n, h)] as const).filter(([, c]) => c > 0).sort((a, b) => b[1] - a[1]).map(([n]) => n);
}

/** The site's own name ("the GST portal"), or undefined when no note names it. */
export const siteNoteName = (host: string | null | undefined): string | undefined => siteNotesFor(host).find((n) => n.name)?.name;

/** A mail or message site: its final submit is "Send". */
export const isSendSite = (host: string | null | undefined): boolean => siteNotesFor(host).some((n) => n.send === true);

/** A site whose sign-in is a QR code scanned with the phone. */
export const isQrLoginSite = (host: string | null | undefined): boolean => siteNotesFor(host).some((n) => n.qrLogin === true);

/** Every search address the notes hold (the real-site rows of lib/engine/search-template.ts). */
export const siteSearchRows = (): SiteSearch[] => SITE_NOTES.flatMap((n) => (n.search ? [n.search] : []));

/** The site's own "blocked from editing" sentences ([] off such a site). */
export const siteEditBlockPhrases = (host: string | null | undefined): string[] => siteNotesFor(host).flatMap((n) => [...(n.blockPhrases?.edit ?? [])]);

/** The hint lines for the AI about the site `host` is on ([] off a noted site). Product-written text, never page text. */
export const siteHints = (host: string | null | undefined, notes: readonly SiteNote[] = SITE_NOTES): string[] =>
  siteNotesFor(host, notes).flatMap((n) => [...(n.hints ?? [])]);
