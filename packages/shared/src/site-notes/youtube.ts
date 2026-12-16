import type { SiteNote } from "./types.ts";

/** A video site: code fills its search address (D-core3-b5). */
export const youtube: SiteNote = {
  id: "youtube", hosts: ["youtube.com"], name: "YouTube",
  search: { host: "www.youtube.com", url: "https://www.youtube.com/results?search_query={session.q}" },
};
