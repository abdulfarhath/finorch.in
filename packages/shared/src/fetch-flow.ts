/**
 * D-fetchflow1: the events of a REAL data fetch (a connector read tool, or a file the user uploads) for the chat's
 * right panel. Code emits them while the fetch runs (apps/web/src/lib/connections/run-tool.ts, the upload route); the
 * panel draws one line per source from them. They go ONLY to the signed-in user's own panel, never to the AI (R2/R3):
 * an item title (a mail subject, a file name) is what the user may already see on a card, masked when it looks like
 * personal data, and at most 80 characters. Pure (zod only).
 */
import { z } from "zod";

export const FETCH_SOURCES = ["outlook", "sharepoint", "onedrive", "gmail", "gdrive", "upload", "other"] as const;
export type FetchSource = (typeof FETCH_SOURCES)[number];
export const FETCH_UNITS = ["mail", "file", "event", "contact", "item"] as const;
export type FetchUnit = (typeof FETCH_UNITS)[number];
export const FETCH_WHY = ["connect", "failed", "file"] as const;
export type FetchWhy = (typeof FETCH_WHY)[number];

export const FETCH_TITLE_MAX = 80;
const zId = z.string().regex(/^[A-Za-z0-9_-]{6,64}$/);
const zText = (max: number) => z.string().max(max).regex(/^[^\p{Cc}]*$/u);

export const zFetchEvent = z.discriminatedUnion("type", [
  /** A fetch begins: the source's line shows (Connect). `retryOf`: the failed fetch this one tries again. */
  z.strictObject({
    type: z.literal("start"), id: zId, chatId: z.uuid().nullable(), source: z.enum(FETCH_SOURCES), app: zText(60), at: z.number(),
    retryOf: zId.optional(),
  }),
  /** The fetch's first item shows its real place (a OneDrive tool that reads a SharePoint team site). */
  z.strictObject({ type: z.literal("source"), id: zId, source: z.enum(FETCH_SOURCES) }),
  /** One mail / file / event came in (Fetch): its title for the user's own list. */
  z.strictObject({ type: z.literal("item"), id: zId, unit: z.enum(FETCH_UNITS), title: zText(FETCH_TITLE_MAX) }),
  /** FINORCH keeps one value (Read): `reading` before it is saved, `done` after. `label` is the value's label. */
  z.strictObject({ type: z.literal("field"), id: zId, key: zText(80), label: zText(60), state: z.enum(["reading", "done"]) }),
  z.strictObject({ type: z.literal("done"), id: zId, at: z.number() }),
  /** `retry`: the server kept what it needs to run this fetch again (a connector read; an upload is retried by the page). */
  z.strictObject({ type: z.literal("error"), id: zId, why: z.enum(FETCH_WHY), retry: z.boolean(), at: z.number() }),
]);
export type FetchEvent = z.infer<typeof zFetchEvent>;

/** A provider id (connections.provider) -> the panel's source line. Unknown apps are "other" (their own name shows). */
export function sourceOfProvider(provider: string): FetchSource {
  switch (provider) {
    case "outlook": return "outlook";
    case "onedrive": return "onedrive";
    case "gmail": return "gmail";
    case "google-drive": return "gdrive";
    default: return "other";
  }
}

/** A title for the user's list: one line, no control characters, at most 80 characters. */
export function fetchTitle(s: string): string {
  const t = String(s ?? "").replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim();
  return t.length > FETCH_TITLE_MAX ? `${t.slice(0, FETCH_TITLE_MAX - 1)}…` : t;
}
