// copied from sbc-firm-os/src/lib/integration/adapters/microsoft.ts (owner's own code, 2026-12-07)
// copied from vcfo-suite/src/lib/sharepoint/graph.ts (owner's own code, 2026-12-07): the nextLink guard
/**
 * D-162: the SharePoint / OneDrive reading parts of the firm-os Microsoft adapter, for the `onedrive` connector:
 * Microsoft Search over every site, OneDrive and shared file (`/search/query`), "shared with me" with the fallback
 * to recent files, the item behind a pasted SharePoint link (`/shares/u!…`), search words and link checks, and
 * where a file sits (`placeOf`). Adapted to FINORCH (R2/R3): nothing here returns rows to the AI; onedrive.ts saves
 * each item in the vault and gives the brain a value NAME and the file name only. firm-os threw
 * `IntegrationError("refused", text)`; here a refused input is `null` and the tool says why in its summary.
 */
import { z } from "zod";
import { graphJson } from "./microsoft";
import type { ToolCtx } from "@orchesh/shared";

const MIN_SEARCH_CHARS = 2;
const MAX_SEARCH_CHARS = 120;
export const MAX_FOUND_FILES = 25;
const MAX_SHARED = 50;
const LINK_MAX = 2_000;
/** Where Microsoft keeps SharePoint and OneDrive for work files. Anything else is stopped. */
const SHAREPOINT_HOST = /\.sharepoint\.com$/i;
const SNIPPET_TAGS = /<\/?c0>|<ddd\/>/g;

const Person = z.object({ user: z.object({ displayName: z.string().nullish() }).nullish() }).nullish();
const Parent = z.object({ driveId: z.string().nullish(), id: z.string().nullish(), path: z.string().nullish() }).nullish();
export const ItemRow = z.object({
  id: z.string().nullish(),
  name: z.string().nullish(),
  size: z.number().nullish(),
  webUrl: z.string().nullish(),
  lastModifiedDateTime: z.string().nullish(),
  lastModifiedBy: Person,
  folder: z.unknown().optional(),
  file: z.object({ mimeType: z.string().nullish() }).passthrough().nullish(),
  parentReference: Parent,
});
export type GraphItem = z.infer<typeof ItemRow>;
const SearchQueryReply = z.object({
  value: z.array(
    z.object({
      hitsContainers: z
        .array(z.object({ hits: z.array(z.object({ summary: z.string().nullish(), resource: ItemRow })).nullish(), total: z.number().nullish() }))
        .nullish(),
    }),
  ),
});
const SharedReply = z.object({
  value: z.array(
    ItemRow.extend({
      remoteItem: ItemRow.extend({
        shared: z.object({ sharedBy: Person, sharedDateTime: z.string().nullish() }).nullish(),
      }).nullish(),
    }),
  ),
});

/** One file or folder found, with what firm-os showed; onedrive.ts keeps it in the vault, never in a prompt. */
export type FoundItem = GraphItem & { snippet?: string; sharedBy?: string; sharedOn?: string };

/** Words to search for: a short plain phrase. Quotes and control characters are dropped, as they would break the query. */
export function cleanSearch(raw: unknown): string | null {
  // eslint-disable-next-line no-control-regex -- control characters are what this drops
  const text = typeof raw === "string" ? raw.replace(/["'\\\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim() : "";
  return text.length < MIN_SEARCH_CHARS || text.length > MAX_SEARCH_CHARS ? null : text;
}

/** A SharePoint or OneDrive address a person pasted: https on sharepoint.com only, no user:password. */
export function cleanLink(raw: unknown): string | null {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (text.length > LINK_MAX || !URL.canParse(text)) return null;
  const url = new URL(text);
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "" || !SHAREPOINT_HOST.test(url.hostname)) return null;
  return url.toString();
}

/** Microsoft's sharing id of a link: "u!" and the link in base64url. */
export const shareIdOf = (link: string): string => `u!${Buffer.from(link, "utf8").toString("base64url")}`;

/** Where a file sits, read from its address: "sites/Tax/Shared Documents/Kanoo" or "OneDrive/Documents". */
export function placeOf(webUrl: string | null | undefined): string {
  if (!webUrl || !URL.canParse(webUrl)) return "";
  let parts: string[];
  try {
    parts = new URL(webUrl).pathname.split("/").filter((part) => part !== "").map((part) => decodeURIComponent(part));
  } catch {
    return "";
  }
  parts.pop();
  if (parts[0] === "personal" && parts[1]) return ["OneDrive", ...parts.slice(2)].join("/");
  return parts.join("/");
}

/**
 * D-fetchflow1: where an item really is, for the user's panel: a SharePoint team site (`*.sharepoint.com`, not the
 * personal `-my.sharepoint.com` or a `/personal/` path) or the user's OneDrive. Unknown = OneDrive.
 */
export function filePlace(webUrl: string | null | undefined): "sharepoint" | "onedrive" {
  if (!webUrl || !URL.canParse(webUrl)) return "onedrive";
  const u = new URL(webUrl);
  const host = u.hostname.toLowerCase();
  if (!host.endsWith(".sharepoint.com") || host.endsWith("-my.sharepoint.com") || u.pathname.startsWith("/personal/")) return "onedrive";
  return "sharepoint";
}

const LIST_FIELDS = "id,name,size,folder,file,lastModifiedDateTime,lastModifiedBy,webUrl,parentReference";

/**
 * Microsoft Search over everything the person can open: every SharePoint site, their OneDrive, and files others
 * have shared with them. Words are matched in names and inside the files.
 */
export async function searchQuery(ctx: ToolCtx, request: Readonly<Record<string, unknown>>, size = MAX_FOUND_FILES): Promise<FoundItem[]> {
  const body = JSON.stringify({ requests: [{ entityTypes: ["driveItem"], from: 0, size: Math.min(size, MAX_FOUND_FILES), ...request }] });
  const raw = await graphJson<unknown>(ctx, "/search/query", { method: "POST", headers: { "content-type": "application/json" }, body });
  const reply = SearchQueryReply.parse(raw);
  const hits = reply.value.flatMap((answer) => (answer.hitsContainers ?? []).flatMap((container) => container.hits ?? []));
  return hits.map((hit) => ({ ...hit.resource, snippet: (hit.summary ?? "").replace(SNIPPET_TAGS, "").replace(/\s+/g, " ").trim().slice(0, 255) }));
}

/** The files most recently changed anywhere the person can open, newest first. */
export const recentFiles = (ctx: ToolCtx, size?: number): Promise<FoundItem[]> =>
  searchQuery(ctx, { query: { queryString: "IsDocument:true" }, sortProperties: [{ name: "lastModifiedDateTime", isDescending: true }] }, size);

/** Files and folders others have shared with the person (OneDrive "Shared with me"); recent files when that fails. */
export async function sharedWithMe(ctx: ToolCtx, max = MAX_SHARED): Promise<{ items: FoundItem[]; fallback: boolean }> {
  try {
    const raw = await graphJson<unknown>(ctx, `/me/drive/sharedWithMe?$top=${Math.min(max, MAX_SHARED)}`);
    const reply = SharedReply.parse(raw);
    if (reply.value.length === 0) return { items: await recentFiles(ctx, max), fallback: true };
    return {
      fallback: false,
      items: reply.value.map((row) => {
        const remote = row.remoteItem;
        const item: GraphItem = remote ? { ...row, ...remote, name: remote.name ?? row.name, folder: remote.folder ?? row.folder } : row;
        return { ...item, sharedBy: remote?.shared?.sharedBy?.user?.displayName ?? "", sharedOn: remote?.shared?.sharedDateTime ?? "" };
      }),
    };
  } catch (e) {
    if (e instanceof Error && e.name === "ConnectionError") throw e; // the link ended: connect again, not a fallback
    return { items: await recentFiles(ctx, max), fallback: true };
  }
}

/** The file or folder behind a link, through Microsoft's sharing lookup. */
export async function itemAtLink(ctx: ToolCtx, link: string): Promise<GraphItem> {
  return ItemRow.parse(await graphJson<unknown>(ctx, `/shares/${encodeURIComponent(shareIdOf(link))}/driveItem?$select=${LIST_FIELDS}`));
}

/** vcfo sharepoint/graph.ts: follow a next page only on Graph itself, so a token is never sent anywhere else. */
export const graphNextLink = (next: unknown): string | null =>
  typeof next === "string" && next.startsWith("https://graph.microsoft.com/v1.0/") ? next.slice("https://graph.microsoft.com/v1.0".length) : null;
