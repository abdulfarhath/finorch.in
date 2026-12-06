/**
 * D-162: the OneDrive connector (OneDrive personal, OneDrive for Business and Excel 365 files in it, through Microsoft
 * Graph v1.0). Our own fetch calls to the official API; no third-party code.
 *
 * Tools (R2/R3: inputs are value NAMES and filters only; files go to the work session; summaries are counts):
 *   onedrive.list                read     files in the root, in a folder, or that match a search -> session.onedrive_1 … _N
 *   onedrive.download            read     one file -> session file file.<item> (ctx.putFile: 10 MB, allowed types)
 *   onedrive.upload              prepare  a session file -> the user's own OneDrive (simple upload, at most 4 MB)
 *   onedrive.excel_read_range    read     one range of an Excel workbook -> CSV session file file.<item>_range
 * (The Excel tool is named onedrive.* because a tool must carry its provider's id: registry.ts.)
 */
import type { ConnectorTool } from "@orchesh/shared";
import { z } from "zod";
import { cleanFileName, FILE_MAX_BYTES } from "../../session-upload";
import { registerProvider, registerTools } from "../registry";
import { graph, graphJson, msProvider, plural, putFileOr, readRef, refBase, seg, zRef } from "./microsoft";

export const ONEDRIVE_SCOPES = ["openid", "email", "offline_access", "User.Read", "Files.ReadWrite"] as const;
/** Graph's simple upload takes at most 4 MB; a larger file needs an upload session. */
export const SIMPLE_UPLOAD_MAX = 4 * 1024 * 1024;
/** Hosts a Graph download link (`@microsoft.graph.downloadUrl`, pre-signed, no token) may point to. */
const DOWNLOAD_HOSTS = [".sharepoint.com", ".1drv.com", ".onedrive.com", ".livefilestore.com", ".sharepoint-df.com"];

registerProvider(msProvider("onedrive", "OneDrive", ONEDRIVE_SCOPES));

type Item = {
  id: string; name?: string; size?: number; lastModifiedDateTime?: string;
  file?: { mimeType?: string }; folder?: unknown; "@microsoft.graph.downloadUrl"?: string;
};

const SELECT = "$select=id,name,size,file,folder,lastModifiedDateTime";
const itemValue = (it: Item) => JSON.stringify({
  k: "onedrive_item", id: it.id, name: it.name ?? "", kind: it.folder ? "dir" : "file", size: it.size ?? 0,
  modified: it.lastModifiedDateTime ?? "", mime: it.file?.mimeType ?? "",
});
const zQuery = z.string().min(1).max(100).regex(/^[^\p{Cc}]+$/u);

const list: ConnectorTool<{ query?: string; folder?: string; max: number }> = {
  name: "onedrive.list",
  description: "List files in OneDrive (max 1 to 50, default 20). Optional `query`: search words; optional `folder`: a folder name from an earlier onedrive.list. Saves each file or folder as session.onedrive_1, session.onedrive_2 and so on; the label shows the file name.",
  kind: "read",
  input: z.strictObject({ query: zQuery.optional(), folder: zRef.optional(), max: z.number().int().min(1).max(50).default(20) }),
  async run(ctx, { query, folder, max }) {
    let path: string;
    if (query) {
      path = `/me/drive/root/search(q='${encodeURIComponent(query.replace(/'/g, "''"))}')?${SELECT}&$top=${max}`;
    } else if (folder) {
      const ref = await readRef(ctx, folder, "onedrive_item");
      if (!ref || ref.kind !== "dir") return { stored: [], summary: "That is not a OneDrive folder. Use a folder name from onedrive.list." };
      path = `/me/drive/items/${seg(ref.id)}/children?${SELECT}&$top=${max}`;
    } else {
      path = `/me/drive/root/children?${SELECT}&$top=${max}`;
    }
    const j = await graphJson<{ value?: Item[] }>(ctx, path);
    let n = 0;
    for (const it of (j.value ?? []).slice(0, max)) {
      if (typeof it.id !== "string") continue;
      n++;
      // The label is the file name: the AI may see file names (never the content). run-tool hides one that looks personal.
      const label = `${it.folder ? "OneDrive folder" : "OneDrive"}: ${cleanFileName(it.name ?? "")}`;
      await ctx.putValue(`onedrive_${n}`, label, itemValue(it));
    }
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
    const it = await graphJson<Item>(ctx, `/me/drive/items/${seg(ref.id)}`);
    if (it.folder || !it.file) return { stored: [], summary: "That is a folder, not a file." };
    if ((it.size ?? 0) > FILE_MAX_BYTES) return { stored: [], summary: "The file is larger than 10 MB. FINORCH did not keep it." };
    const url = it["@microsoft.graph.downloadUrl"];
    if (!url || !downloadUrlOk(url)) throw new Error("graph: no download link");
    // The link is pre-signed and short-lived: no token goes with it (the token never leaves graph.microsoft.com).
    const r = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!r.ok) throw new Error(`download ${r.status}`);
    if (Number(r.headers.get("content-length") ?? 0) > FILE_MAX_BYTES) return { stored: [], summary: "The file is larger than 10 MB. FINORCH did not keep it." };
    const bytes = new Uint8Array(await r.arrayBuffer());
    const refused = await putFileOr(ctx, refBase(item), it.name ?? "file", it.file.mimeType ?? "", bytes);
    return { stored: [], summary: refused ?? "Downloaded 1 file from OneDrive." };
  },
};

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

const upload: ConnectorTool<{ file: string; folder?: string }> = {
  name: "onedrive.upload",
  description: "Upload a file of this chat (file.x) to the user's own OneDrive, at most 4 MB. Optional `folder`: a folder name from onedrive.list (else the top folder). A file with the same name is kept: the new one gets a new name. Saves the new file as session.onedrive_upload.",
  kind: "prepare",
  input: z.strictObject({ file: z.string().regex(/^file\.[a-z][a-z0-9_]{0,59}$/), folder: zRef.optional() }),
  async run(ctx, { file, folder }) {
    const f = await ctx.fileOf?.(file);
    if (!f) return { stored: [], summary: "There is no such file in this chat." };
    // shortcut: simple upload only (4 MB) — upgrade: a Graph upload session (createUploadSession, 10 MB chunks) for larger files
    if (f.bytes.length > SIMPLE_UPLOAD_MAX) return { stored: [], summary: "The file is larger than 4 MB. FINORCH cannot upload it to OneDrive yet." };
    let parent = "/me/drive/root";
    if (folder) {
      const ref = await readRef(ctx, folder, "onedrive_item");
      if (!ref || ref.kind !== "dir") return { stored: [], summary: "That is not a OneDrive folder. Use a folder name from onedrive.list." };
      parent = `/me/drive/items/${seg(ref.id)}`;
    }
    const it = await graphJson<Item>(ctx, `${parent}:/${encodeURIComponent(driveName(f.fileName))}:/content?@microsoft.graph.conflictBehavior=rename`, {
      method: "PUT", headers: { "content-type": f.mime || "application/octet-stream" }, body: Buffer.from(f.bytes),
    });
    if (typeof it.id === "string") await ctx.putValue("onedrive_upload", `OneDrive: ${cleanFileName(it.name ?? "")}`, itemValue(it));
    return { stored: [], summary: "Uploaded 1 file to OneDrive." };
  },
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
      `/me/drive/items/${seg(ref.id)}/workbook/worksheets/${encodeURIComponent(sheet)}/range(address='${range.toUpperCase()}')?$select=values`);
    const rows = Array.isArray(j.values) ? j.values.filter(Array.isArray) : [];
    const cols = rows.reduce((m, r) => Math.max(m, r.length), 0);
    if (!rows.length || !cols || rows.every((r) => r.every((v) => v === "" || v === null))) return { stored: [], summary: "The range is empty." };
    const name = `${refBase(workbook)}_range`;
    const refused = await putFileOr(ctx, name, `${sheet} ${range.replace(/[:$]/g, "_")}.csv`, "text/csv", new TextEncoder().encode(toCsv(rows)));
    return { stored: [], summary: refused ?? `Read ${plural(rows.length, "row", "rows")} and ${plural(cols, "column", "columns")} from Excel.` };
  },
};

registerTools("onedrive", [list as ConnectorTool, download as ConnectorTool, upload as ConnectorTool, readRange as ConnectorTool]);
