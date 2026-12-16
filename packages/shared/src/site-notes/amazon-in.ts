import type { SiteNote } from "./types.ts";

/** A shop: code fills its search address (D-core3-b5). Its exact host only (the search row's rule). */
export const amazonIn: SiteNote = {
  id: "amazon-in", hosts: ["www.amazon.in"], subdomains: false,
  search: { host: "www.amazon.in", url: "https://www.amazon.in/s?k={session.q}" },
};
