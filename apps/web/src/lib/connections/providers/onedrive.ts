/**
 * D-162: the OneDrive connector (OneDrive personal, OneDrive for Business and Excel 365 files in it, through Microsoft
 * Graph v1.0). Our own fetch calls to the official API; no third-party code.
 *
 * Tools (R2/R3: inputs are value NAMES and filters only; files go to the work session; summaries are counts):
 *   onedrive.list                read     files in the root, in a folder, or that match a search -> session.onedrive_1 … _N
 *   onedrive.download            read     one file -> session file file.<item> (ctx.putFile: 10 MB, allowed types)
 *   onedrive.upload              prepare  a session file -> the user's own OneDrive (simple upload, at most 4 MB)
 *   onedrive.excel_read_range    read     one range of an Excel workbook -> CSV session file file.<item>_range
 *   onedrive.search_all          read     Microsoft Search over every SharePoint site, OneDrive and shared file
 *   onedrive.shared_with_me      read     files others shared (recent files when Microsoft does not answer that list)
 *   onedrive.open_link           read     the file or folder behind a pasted SharePoint / OneDrive link
 * (The Excel and SharePoint tools are named onedrive.* because a tool must carry its provider's id: registry.ts.)
 * A ref keeps the item's drive id when it is not in the user's own OneDrive (SharePoint, shared), so download,
 * folder listing, upload and Excel work there too. Search, shared, link and the download hand-off are copied from
 * firm-os (graph-files.ts, graph-http.ts).
 */
import type { ConnectorTool, ToolCtx, ToolResult } from "@orchesh/shared";
import { z } from "zod";
import { cleanFileName, FILE_MAX_BYTES } from "../../session-upload";
import { registerProvider, registerTools } from "../registry";
import { cleanLink, cleanSearch, filePlace, graphNextLink, itemAtLink, placeOf, searchQuery, sharedWithMe, type FoundItem } from "./graph-files";
import { fetchHandOff, UpstreamError } from "./graph-http";
import { GRAPH_ID_RE, graphJson, itemPath, msProvider, plural, putFileOr, readRef, refBase, zRef } from "./microsoft";

/** Files.ReadWrite.All: the user's OneDrive and every SharePoint / shared file the user can open (delegated). */
export const ONEDRIVE_SCOPES = ["openid", "email", "offline_access", "User.Read", "Files.ReadWrite.All"] as const;
/** Graph's simple upload takes at most 4 MB; a larger file needs an upload session. */
export const SIMPLE_UPLOAD_MAX = 4 * 1024 * 1024;
/** Hosts a Graph download link (`@microsoft.graph.downloadUrl`, pre-signed, no token) may point to. */
const DOWNLOAD_HOSTS = [".sharepoint.com", ".1drv.com", ".onedrive.com", ".livefilestore.com", ".sharepoint-df.com"];

registerProvider(msProvider("onedrive", "OneDrive", ONEDRIVE_SCOPES));

type Item = {
  id: string; name?: string | null; size?: number | null; lastModifiedDateTime?: string | null; webUrl?: string | null;
  file?: { mimeType?: string | null } | null; folder?: unknown; "@microsoft.graph.downloadUrl"?: string;
  parentReference?: { driveId?: string | null } | null;
};

const SELECT = "$select=id,name,size,file,folder,lastModifiedDateTime,webUrl,parentReference";
/** The ref of an item (vault only): Graph id, drive id when known, and what a card may show the user. */
const itemValue = (it: Item & Partial<FoundItem>, drive?: string) => {
  const d = drive ?? it.parentReference?.driveId ?? undefined;
  return JSON.stringify({
    k: "onedrive_item", id: it.id, ...(d && GRAPH_ID_RE.test(d) ? { drive: d } : {}), name: it.name ?? "", kind: it.folder ? "dir" : "file",
    size: it.size ?? 0, modified: it.lastModifiedDateTime ?? "", mime: it.file?.mimeType ?? "", in: placeOf(it.webUrl),
    ...(it.snippet ? { snippet: it.snippet } : {}), ...(it.sharedBy ? { sharedBy: it.sharedBy } : {}),
  });
};
const itemLabel = (it: Item) => `${it.folder ? "OneDrive folder" : "OneDrive"}: ${cleanFileName(it.name ?? "")}`;

/** Saves found items as session.onedrive_1 … ; the label is the file name (run-tool hides one that looks personal). */
async function saveItems(ctx: ToolCtx, items: readonly (Item & Partial<FoundItem>)[], max: number): Promise<number> {
  let n = 0;
  for (const it of items) {
    if (n >= max) break;
    if (typeof it.id !== "string" || !GRAPH_ID_RE.test(it.id)) continue;
    n++;
    ctx.progress?.({ unit: "file", title: cleanFileName(it.name ?? ""), place: filePlace(it.webUrl) });
    await ctx.putValue(`onedrive_${n}`, itemLabel(it), itemValue(it));
  }
  return n;
}
const zQuery = z.string().min(1).max(100).regex(/^[^\p{Cc}]+$/u);

const list: ConnectorTool<{ query?: string; folder?: string; max: number }> = {
  name: "onedrive.list",
  description: "List files in OneDrive (max 1 to 50, default 20). Optional `query`: search words; optional `folder`: a folder name from an earlier onedrive.list. Saves each file or folder as session.onedrive_1, session.onedrive_2 and so on; the label shows the file name.",
  kind: "read",
  input: z.strictObject({ query: zQuery.optional(), folder: zRef.optional(), max: z.number().int().min(1).max(50).default(20) }),
  async run(ctx, { query, folder, max }) {
    let path: string;
    let drive: string | undefined;
    if (query) {
      path = `/me/drive/root/search(q='${encodeURIComponent(query.replace(/'/g, "''"))}')?${SELECT}&$top=${max}`;
    } else if (folder) {
      const ref = await readRef(ctx, folder, "onedrive_item");
      if (!ref || ref.kind !== "dir") return { stored: [], summary: "That is not a OneDrive folder. Use a folder name from onedrive.list." };
      path = `${itemPath(ref)}/children?${SELECT}&$top=${max}`;
      drive = typeof ref.drive === "string" ? ref.drive : undefined;
    } else {
      path = `/me/drive/root/children?${SELECT}&$top=${max}`;
    }
    const items: Item[] = [];
    // vcfo: follow Graph's next pages (on Graph only) until `max` items or 5 pages.
    for (let page = 0; page < 5 && items.length < max; page++) {
      const j = await graphJson<{ value?: Item[]; "@odata.nextLink"?: string }>(ctx, path);
      items.push(...(j.value ?? []).map((it) => (drive && !it.parentReference?.driveId ? { ...it, parentReference: { driveId: drive } } : it)));
      const next = graphNextLink(j["@odata.nextLink"]);
      if (!next) break;
      path = next;
    }
    const n = await saveItems(ctx, items, max);
    return { stored: [], summary: n ? `Found ${plural(n, "item", "items")} in OneDrive.` : "No files found in OneDrive." };
  },
};

const download: ConnectorTool<{ item: string }> = {
  name: "onedrive.download",
  description: "Download one OneDrive file into this chat's files (PDF, image, CSV, TXT, XLSX or DOCX, up to 10 MB). `item`: a name from onedrive.list (session.onedrive_1). Saves it as file.<item>.",
  kind: "read",
  input: z.strictObject({ item: zRef }),
  async run(ctx, { item }) {
    const ref = await readRef(ctx, item, "onedrive_item");
    if (!ref) return { stored: [], summary: "That is not a OneDrive file. Use a name from onedrive.list." };
    const it = await graphJson<Item>(ctx, itemPath(ref));
    if (it.folder || !it.file) return { stored: [], summary: "That is a folder, not a file." };
    if ((it.size ?? 0) > FILE_MAX_BYTES) return { stored: [], summary: TOO_BIG };
    const url = it["@microsoft.graph.downloadUrl"];
    if (!url) throw new Error("graph: no download link");
    // firm-os hand-off: the link is pre-signed and short-lived; no token or header goes with it, no redirect is
    // followed, the host must be Microsoft's, and reading stops past 10 MB.
    let bytes: Buffer;
    try {
      bytes = await fetchHandOff(ctx, url, (u) => downloadUrlOk(u.toString()), { maxBytes: FILE_MAX_BYTES, timeoutMs: 60_000 });
    } catch (e) {
      if (e instanceof UpstreamError && e.code === "too_large") return { stored: [], summary: TOO_BIG };
      throw e;
    }
    ctx.progress?.({ unit: "file", title: cleanFileName(it.name ?? ""), place: filePlace(it.webUrl) });
    const refused = await putFileOr(ctx, refBase(item), it.name ?? "file", it.file.mimeType ?? "", bytes);
    return { stored: [], summary: refused ?? "Downloaded 1 file from OneDrive." };
  },
};

const TOO_BIG = "The file is larger than 10 MB. FINORCH did not keep it.";

/** A Graph download link: https on a Microsoft file host. */
export function downloadUrlOk(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && DOWNLOAD_HOSTS.some((h) => u.hostname.endsWith(h));
  } catch {
    return false;
  }
}

/** Characters OneDrive does not allow in a file name. */
const driveName = (n: string) => cleanFileName(n).replace(/[*:<>?|#%]/g, "_");

/** Puts a chat file in `parent` ("/me/drive/root" or a folder path); null summary when refused before any write. */
async function putUpload(ctx: ToolCtx, file: string, resolveParent: () => Promise<string | { refuse: string }>): Promise<ToolResult> {
  const f = await ctx.fileOf?.(file);
  if (!f) return { stored: [], summary: "There is no such file in this chat." };
  // shortcut: simple upload only (4 MB) — upgrade: a Graph upload session (createUploadSession, 10 MB chunks) for larger files
  if (f.bytes.length > SIMPLE_UPLOAD_MAX) return { stored: [], summary: "The file is larger than 4 MB. FINORCH cannot upload it to OneDrive yet." };
  const parent = await resolveParent();
  if (typeof parent !== "string") return { stored: [], summary: parent.refuse };
  const it = await graphJson<Item>(ctx, `${parent}:/${encodeURIComponent(driveName(f.fileName))}:/content?@microsoft.graph.conflictBehavior=rename`, {
    method: "PUT", headers: { "content-type": f.mime || "application/octet-stream" }, body: Buffer.from(f.bytes),
  });
  if (typeof it.id === "string") await ctx.putValue("onedrive_upload", itemLabel(it), itemValue(it));
  return { stored: [], summary: "Uploaded 1 file to OneDrive." };
}

const FILE_RE = /^file\.[a-z][a-z0-9_]{0,59}$/;

// D-rev-conn-fix: the top of the user's own OneDrive is private (prepare, no Yes). Any folder may be shared with
// other people (and SharePoint is a team's), so saving into a folder is a send: onedrive.upload_shared.
const upload: ConnectorTool<{ file: string }> = {
  name: "onedrive.upload",
  description: "Upload a file of this chat (file.x) to the top folder of the user's own OneDrive (private), at most 4 MB. For a folder use onedrive.upload_shared. A file with the same name is kept: the new one gets a new name. Saves the new file as session.onedrive_upload.",
  kind: "prepare",
  input: z.strictObject({ file: z.string().regex(FILE_RE) }),
  run: (ctx, { file }) => putUpload(ctx, file, async () => "/me/drive/root"),
};

const uploadShared: ConnectorTool<{ file: string; folder: string }> = {
  name: "onedrive.upload_shared",
  description: "Upload a file of this chat (file.x) into a OneDrive or SharePoint folder (`folder`: a folder name from onedrive.list or onedrive.search_all), at most 4 MB. Other people may see it there, so the user says yes first. A file with the same name is kept: the new one gets a new name. Saves the new file as session.onedrive_upload.",
  kind: "send",
  sendWhat: "the file into the folder",
  input: z.strictObject({ file: z.string().regex(FILE_RE), folder: zRef }),
  run: (ctx, { file, folder }) => putUpload(ctx, file, async () => {
    const ref = await readRef(ctx, folder, "onedrive_item");
    if (!ref || ref.kind !== "dir") return { refuse: "That is not a OneDrive or SharePoint folder. Use a folder name from onedrive.list." };
    return itemPath(ref);
  }),
};

/** A worksheet name: Excel allows up to 31 characters, none of [ ] : * ? / \ (and no quote here). */
const zSheet = z.string().regex(/^[^[\]:*?/\\'\p{Cc}]{1,31}$/u);
/** A cell or a range in A1 style ("B2", "A1:D40"). */
const zRange = z.string().regex(/^\$?[A-Za-z]{1,3}\$?[0-9]{1,7}(:\$?[A-Za-z]{1,3}\$?[0-9]{1,7})?$/);

/** One CSV field (RFC 4180): quoted when it holds a comma, a quote or a line break. */
const csvField = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (rows: readonly (readonly unknown[])[]) => rows.map((r) => r.map(csvField).join(",")).join("\r\n") + "\r\n";

const readRange: ConnectorTool<{ workbook: string; sheet: string; range: string }> = {
  name: "onedrive.excel_read_range",
  description: "Read one range of an Excel workbook in OneDrive (Excel 365). `workbook`: a file name from onedrive.list (session.onedrive_1); `sheet`: the sheet name; `range`: like A1:D40. Saves the cells as a CSV file file.<workbook>_range.",
  kind: "read",
  input: z.strictObject({ workbook: zRef, sheet: zSheet, range: zRange }),
  async run(ctx, { workbook, sheet, range }) {
    const ref = await readRef(ctx, workbook, "onedrive_item");
    if (!ref || ref.kind !== "file") return { stored: [], summary: "That is not a OneDrive file. Use a name from onedrive.list." };
    const j = await graphJson<{ values?: unknown[][] }>(ctx,
      `${itemPath(ref)}/workbook/worksheets/${encodeURIComponent(sheet)}/range(address='${range.toUpperCase()}')?$select=values`);
    const rows = Array.isArray(j.values) ? j.values.filter(Array.isArray) : [];
    const cols = rows.reduce((m, r) => Math.max(m, r.length), 0);
    if (!rows.length || !cols || rows.every((r) => r.every((v) => v === "" || v === null))) return { stored: [], summary: "The range is empty." };
    const name = `${refBase(workbook)}_range`;
    const refused = await putFileOr(ctx, name, `${sheet} ${range.replace(/[:$]/g, "_")}.csv`, "text/csv", new TextEncoder().encode(toCsv(rows)));
    return { stored: [], summary: refused ?? `Read ${plural(rows.length, "row", "rows")} and ${plural(cols, "column", "columns")} from Excel.` };
  },
};

const searchAll: ConnectorTool<{ query: string; max: number }> = {
  name: "onedrive.search_all",
  description: "Search every SharePoint site, the user's OneDrive and files others shared, in file names and inside files. `query`: 2 to 120 characters. Max 1 to 25, default 10. Saves each match as session.onedrive_1, session.onedrive_2 and so on; the label shows the file name.",
  kind: "read",
  input: z.strictObject({ query: z.string().max(120), max: z.number().int().min(1).max(25).default(10) }),
  async run(ctx, { query, max }) {
    const words = cleanSearch(query);
    if (!words) return { stored: [], summary: "Search with 2 to 120 characters, like a file name or a client name." };
    const n = await saveItems(ctx, (await searchQuery(ctx, { query: { queryString: words } }, max)) as (Item & FoundItem)[], max);
    return { stored: [], summary: n ? `Found ${plural(n, "file", "files")} in SharePoint and OneDrive.` : "No file matches." };
  },
};

const shared: ConnectorTool<{ max: number }> = {
  name: "onedrive.shared_with_me",
  description: "List the files others shared with the user (OneDrive and SharePoint). Max 1 to 50, default 20. Saves each as session.onedrive_1, session.onedrive_2 and so on.",
  kind: "read",
  input: z.strictObject({ max: z.number().int().min(1).max(50).default(20) }),
  async run(ctx, { max }) {
    const r = await sharedWithMe(ctx, max);
    const n = await saveItems(ctx, r.items as (Item & FoundItem)[], max);
    if (!n) return { stored: [], summary: "No shared files found." };
    return { stored: [], summary: r.fallback ? `Microsoft did not give the shared list. Found the ${n === 1 ? "newest file" : `${n} newest files`} instead.` : `Found ${plural(n, "shared file", "shared files")}.` };
  },
};

const openLink: ConnectorTool<{ link: string }> = {
  name: "onedrive.open_link",
  description: "Open the file or folder behind a SharePoint or OneDrive link (https://….sharepoint.com/…). `link`: the name of the value that holds the link (session.x). Saves it as session.onedrive_link; a folder can then go to onedrive.list, a file to onedrive.download.",
  kind: "read",
  // A link in the input itself is refused by run-tool's secret check (a long mixed token): the brain names a value.
  input: z.strictObject({ link: zRef }),
  async run(ctx, { link }) {
    const clean = cleanLink(await ctx.getValue?.(link));
    if (!clean) return { stored: [], summary: "Only a SharePoint or OneDrive link (https, sharepoint.com) can be opened." };
    const it = await itemAtLink(ctx, clean);
    if (typeof it.id !== "string" || !GRAPH_ID_RE.test(it.id)) return { stored: [], summary: "Microsoft did not find a file behind that link." };
    await ctx.putValue("onedrive_link", itemLabel(it as Item), itemValue(it as Item));
    return { stored: [], summary: it.folder ? "Opened 1 folder." : "Opened 1 file." };
  },
};

registerTools("onedrive", [
  list as ConnectorTool, download as ConnectorTool, upload as ConnectorTool, uploadShared as ConnectorTool, readRange as ConnectorTool,
  searchAll as ConnectorTool, shared as ConnectorTool, openLink as ConnectorTool,
]);
