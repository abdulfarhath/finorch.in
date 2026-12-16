/**
 * D-sites (owner, 16 Dec 2026: "General rules only … One file per site"): the shape of one site's notes. Every fact that
 * holds for ONE site (its name on screen, its search address, that its final submit is Send, that it signs in by QR code,
 * its own refusal sentences, a plain hint line for the AI) lives in that site's own file in this folder, never in the shared
 * engine, the snapshot core, the brain or a prompt. `siteNotesFor(host)` (index.ts) gives only the notes of the host the
 * run's tab is on. All text here is written by the product, never fetched from a page (R3).
 */

export interface SiteSearch {
  /** The exact host the address is for (matched with sameSite: equal, with or without one leading "www."). */
  host: string;
  /** An https address on `host` with exactly one `{session.x}` slot in its query (lib/engine/search-template.ts checks it). */
  url: string;
}

export interface SiteNote {
  /** Short id, the file's name ("message-app-x"). */
  id: string;
  /**
   * The hosts this note is for, lower case. A host matches when it is the same site (sameSite) or a subdomain of one of
   * these (`subdomains`, on by default): "chat.example.com" is covered by "example.com".
   */
  hosts: readonly string[];
  /** Off: only the hosts themselves (and their "www." form), no other subdomain. */
  subdomains?: boolean;
  /** The site's own name in the app's words ("the GST portal"). Unset: the host shows as itself. */
  name?: string;
  /** The site's direct search address, filled by code (D-core3-b5). */
  search?: SiteSearch;
  /** A mail or message app: its final submit is a "Send" button (D-108 words, the draft card of panel spec 4). */
  send?: boolean;
  /** Its sign-in is a QR code scanned with the phone: no login to fill, no captcha. */
  qrLogin?: boolean;
  /**
   * Refusal sentences only this site prints, matched like the general ones in @orchesh/snapshot site-block.ts (by hash on
   * free text, never read): `edit` = the site says this browser is blocked from editing.
   */
  blockPhrases?: { edit?: readonly string[] };
  /** Short plain lines for the AI about this site, sent only while the run's tab is on it (explorer {{site_notes}}). */
  hints?: readonly string[];
}
