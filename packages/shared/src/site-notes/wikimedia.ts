import type { SiteNote } from "./types.ts";

/**
 * The wikis of one foundation (an encyclopedia, a dictionary, …): when this browser's network address is blocked from
 * editing, they print their own block sentences next to the general ones (@orchesh/snapshot site-block.ts editBlockOf).
 * Live run 5: those sentences, matched by hash only.
 */
export const wikimedia: SiteNote = {
  id: "wikimedia",
  hosts: ["wikipedia.org", "wiktionary.org", "wikimedia.org", "wikidata.org", "wikibooks.org", "wikiquote.org", "wikisource.org", "wikiversity.org", "wikivoyage.org", "wikinews.org", "mediawiki.org"],
  blockPhrases: { edit: ["This block affects editing on all Wikimedia wikis.", "Your IP address is in a range that has been blocked on all Wikimedia Foundation wikis."] },
};
