import type { SiteNote } from "./types.ts";

/** A mail app: its final submit is Send. More specific than google.ts, so its name wins on its host. */
export const gmail: SiteNote = { id: "gmail", hosts: ["mail.google.com"], name: "Gmail", send: true };
