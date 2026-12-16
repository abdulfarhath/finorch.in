import type { SiteNote } from "./types.ts";

/** A chat app on the web: its final submit is Send, it signs in by QR code. */
export const telegram: SiteNote = { id: "telegram", hosts: ["telegram.org"], name: "Telegram", send: true, qrLogin: true };
