import type { SiteNote } from "./types.ts";

/** A search engine: code fills its search address (D-core3-b5). */
export const google: SiteNote = {
  id: "google", hosts: ["google.com"], name: "Google",
  search: { host: "www.google.com", url: "https://www.google.com/search?q={session.q}" },
};
