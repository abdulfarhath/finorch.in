import type { SiteNote } from "./types.ts";

/** A chat app on the web: its final submit is Send, it signs in by QR code. */
export const whatsapp: SiteNote = { id: "whatsapp", hosts: ["whatsapp.com"], name: "WhatsApp", send: true, qrLogin: true };
