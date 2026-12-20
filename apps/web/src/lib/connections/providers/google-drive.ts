/**
 * D-161: the Google Drive connector (Drive + Sheets). Own fetch calls to the official APIs: Drive v3
 * (www.googleapis.com/drive/v3, uploads at www.googleapis.com/upload/drive/v3) and Sheets v4
 * (sheets.googleapis.com/v4); no third-party code. Scopes: openid email drive.file drive.readonly spreadsheets.
 *
 * Value-blind (R2/R3): the brain names files by number (`session.drive_3`, its label is the file name); code keeps
 * the Drive id in the vault and the content as a session file (`file.drive_3`). A sheet range comes back as a CSV
 * session file, never as text for the AI. Adding rows to a sheet is kind "send" (others may see the sheet): the
 * approve card first (D-cc2). An upload to the top of the user's own Drive is kind "prepare"; into a folder (it may be shared) it is kind "send".
 */
import { randomBytes } from "node:crypto";
import { type ConnectorTool, type ToolCtx, type ToolResult } from "@orchesh/shared";
import { z } from "zod";
import { FILE_MAX_BYTES, UploadError } from "../../session-upload";
import { TooLargeError, readCappedBytes } from "../capped";
import { registerProvider, registerTools } from "../registry";
import { GOOGLE_ID_RE, googleProvider, idOf, isValueName, okJson, plural } from "./google";

export const DRIVE_API = "https://www.googleapis.com/drive/v3";
export const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
export const SHEETS_API = "https://sheets.googleapis.com/v4";
export const DRIVE_SCOPES = [
  "openid", "email", "https://www.googleapis.com/auth/drive.file", "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/spreadsheets",
] as const;

registerProvider(googleProvider({
  id: "google-drive", name: "Google Drive", scopes: DRIVE_SCOPES, apiHosts: ["www.googleapis.com", "sheets.googleapis.com"],
}));

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const GAPPS = "application/vnd.google-apps.";
/** Google files have no bytes of their own: they are exported (Docs, Slides, Drawings as PDF; Sheets as XLSX). */
const EXPORT: Record<string, { mime: string; ext: string }> = {
  [`${GAPPS}document`]: { mime: "application/pdf", ext: "pdf" },
  [`${GAPPS}presentation`]: { mime: "application/pdf", ext: "pdf" },
  [`${GAPPS}drawing`]: { mime: "application/pdf", ext: "pdf" },
  [`${GAPPS}spreadsheet`]: { mime: XLSX, ext: "xlsx" },
};
const KIND: Record<string, string> = {
  [`${GAPPS}folder`]: "folder", [`${GAPPS}document`]: "Google Doc", [`${GAPPS}spreadsheet`]: "Google Sheet", [`${GAPPS}presentation`]: "Google Slides",
};

// ── refs ──
/** A Drive file the brain names: `session.drive_3` (from google-drive.list) or `session.drive_<x>` (an upload). */
const DRIVE_REF = /^(?:session\.)?(drive_[a-z0-9_]{1,54})$/;
const slugOf = (ref: string) => DRIVE_REF.exec(ref)![1]!;
// Bare refs become value / file names ("drive_3" -> "session.drive_3", "rows" -> "file.rows") before run-tool's
// secret check, which takes a bare letters-and-digits word for a secret (hints.ts mixedToken) but never a value name.
const zDriveRef = z.string().regex(DRIVE_REF, "name a Drive file: session.drive_<n>").transform((r) => `session.${slugOf(r)}`);
const zFileName = z.string().regex(/^(?:file\.)?[a-z][a-z0-9_]{0,59}$/, "name a file: file.<name>").transform((r) => (r.startsWith("file.") ? r : `file.${r}`));
/** A sheet tab ("Sheet1", "March 2026") and an A1 range without the tab ("A1:D20", "A:C"). */
const zTab = z.string().regex(/^[A-Za-z0-9 _.-]{1,60}$/, "a tab name: letters, digits, spaces").optional();
const zRange = z.string().regex(/^[A-Z]{1,3}[0-9]{0,7}(?::[A-Z]{1,3}[0-9]{0,7})?$/, "an A1 range like A1:D20, without the tab");
const a1Of = (tab: string | undefined, range: string) => (tab ? `'${tab}'!${range}` : range);

// ── CSV (RFC 4180) ──
/** Rows to CSV: a cell with a comma, quote or line break is quoted. */
export function toCsv(rows: readonly (readonly unknown[])[]): string {
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, "\"\"")}"` : s;
  };
  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + (rows.length ? "\r\n" : "");
}

/** CSV to rows (quoted cells, "" inside quotes, CRLF or LF). A last empty line is dropped. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const t = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (quoted) {
      if (ch === "\"" && t[i + 1] === "\"") { cell += "\""; i++; } else if (ch === "\"") quoted = false; else cell += ch;
    } else if (ch === "\"" && cell === "") quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && t[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** Drive's search text: `'` and `\` escaped (Drive API "Search for files": string values). */
export const driveQuoted = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

const list: ConnectorTool<{ name?: string; max?: number }> = {
  name: "google-drive.list",
  description: "List files in Google Drive, newest first (max 50). name: part of the file name, or a value name (session.x). Saves each file as session.drive_<n>; its label is the file name.",
  kind: "read",
  input: z.strictObject({
    name: z.string().min(1).max(100).refine((s) => !/\p{Cc}/u.test(s), "no control characters").optional(),
    max: z.number().int().min(1).max(50).optional(),
  }),
  async run(ctx, input) {
    const max = input.max ?? 20;
    const name = input.name && isValueName(input.name) ? ((await ctx.getValue?.(input.name)) ?? "").trim().slice(0, 100) : input.name;
    if (input.name && !name) return { stored: [], summary: `There is no value ${input.name}.` };
    const q = ["trashed = false", ...(name ? [`name contains ${driveQuoted(name)}`] : [])].join(" and ");
    const params = new URLSearchParams({
      q, pageSize: String(max), orderBy: "modifiedTime desc", fields: "files(id,name,mimeType)",
      supportsAllDrives: "true", includeItemsFromAllDrives: "true",
    });
    const r = await okJson<{ files?: { id?: string; name?: string; mimeType?: string }[] }>(await ctx.authFetch(`${DRIVE_API}/files?${params}`), "drive list");
    const files = (r.files ?? []).filter((f) => f.id && GOOGLE_ID_RE.test(f.id)).slice(0, max);
    if (!files.length) return { stored: [], summary: name ? "No Drive file has that name." : "There are no files in Drive." };
    let n = 0;
    for (const f of files) {
      n++;
      ctx.progress?.({ unit: "file", title: f.name || `Drive file ${n}` });
      const kind = KIND[f.mimeType ?? ""];
      await ctx.putValue(`drive_${n}`, `${f.name || `Drive file ${n}`}${kind ? ` (${kind})` : ""}`, f.id!);
    }
    const names = n === 1 ? "session.drive_1" : `session.drive_1 to session.drive_${n}`;
    return { stored: [], summary: `${plural(n, "Drive file")} saved as ${names}. Each label is the file name.` };
  },
};

const download: ConnectorTool<{ file: string }> = {
  name: "google-drive.download",
  description: "Save one Drive file in the chat as file.drive_<n> (file: session.drive_<n>). Google Docs and Slides come as PDF, Google Sheets as XLSX.",
  kind: "read",
  input: z.strictObject({ file: zDriveRef }),
  async run(ctx, input) {
    const slug = slugOf(input.file);
    const id = await idOf(ctx.getValue?.bind(ctx), `session.${slug}`);
    if (!id) return { stored: [], summary: `There is no Drive file session.${slug}. List the files first.` };
    const meta = await okJson<{ name?: string; mimeType?: string; size?: string }>(
      await ctx.authFetch(`${DRIVE_API}/files/${id}?fields=name,mimeType,size&supportsAllDrives=true`), "drive file");
    const mime = meta.mimeType ?? "application/octet-stream";
    if (mime === `${GAPPS}folder`) return { stored: [], summary: `session.${slug} is a folder, not a file.` };
    const exp = EXPORT[mime];
    if (mime.startsWith(GAPPS) && !exp) return { stored: [], summary: `session.${slug} is a Google file of a kind FINORCH cannot save.` };
    if (Number(meta.size ?? 0) > FILE_MAX_BYTES) return { stored: [], summary: `session.${slug} is larger than 10 MB. It was not saved.` };
    const url = exp
      ? `${DRIVE_API}/files/${id}/export?mimeType=${encodeURIComponent(exp.mime)}`
      : `${DRIVE_API}/files/${id}?alt=media&supportsAllDrives=true`;
    const r = await ctx.authFetch(url);
    if (!r.ok) throw new Error(`drive download ${r.status}`);
    // A Google Doc or Sheet export has no size before it comes: count the bytes and stop past 10 MB.
    let bytes: Uint8Array;
    try {
      bytes = await readCappedBytes(r, FILE_MAX_BYTES);
    } catch (e) {
      if (e instanceof TooLargeError) return { stored: [], summary: `session.${slug} is larger than 10 MB. It was not saved.` };
      throw e;
    }
    const base = (meta.name || slug).trim();
    const fileName = exp && !base.toLowerCase().endsWith(`.${exp.ext}`) ? `${base}.${exp.ext}` : base;
    ctx.progress?.({ unit: "file", title: fileName });
    try {
      await ctx.putFile(`file.${slug}`, fileName, exp?.mime ?? mime, bytes);
    } catch (e) {
      if (e instanceof UploadError) {
        return { stored: [], summary: `session.${slug} was not saved: only PDF, image, CSV, TXT, XLSX or DOCX files up to 10 MB.` };
      }
      throw e;
    }
    return { stored: [], summary: `Saved session.${slug} as file.${slug}${exp ? ` (${exp.ext.toUpperCase()})` : ""}.` };
  },
};

/** Saves a chat file as a new Drive file (own root, or inside `folder` when given); the summary is a plain line. */
async function uploadTo(ctx: ToolCtx, input: { file: string; folder?: string }): Promise<ToolResult> {
  const fileName = input.file.startsWith("file.") ? input.file : `file.${input.file}`;
  const f = await ctx.fileOf?.(fileName);
  if (!f) return { stored: [], summary: `There is no file ${fileName} in this chat.` };
  const folder = input.folder ? await idOf(ctx.getValue?.bind(ctx), `session.${slugOf(input.folder)}`) : null;
  if (input.folder && !folder) return { stored: [], summary: `There is no Drive folder ${input.folder}. List the files first.` };
  const boundary = `finorch-${randomBytes(12).toString("hex")}`;
  const meta = JSON.stringify({ name: f.fileName, ...(folder ? { parents: [folder] } : {}) });
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\ncontent-type: ${f.mime}\r\n\r\n`, "utf8"),
    Buffer.from(f.bytes),
    Buffer.from(`\r\n--${boundary}--\r\n`, "utf8"),
  ]);
  const r = await ctx.authFetch(`${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id&supportsAllDrives=true`, {
    method: "POST", headers: { "content-type": `multipart/related; boundary=${boundary}` }, body,
  });
  if (folder && (r.status === 403 || r.status === 404)) {
    return { stored: [], summary: "Drive did not let FINORCH save into that folder. Save it without a folder, or use a folder FINORCH made." };
  }
  const made = await okJson<{ id?: string }>(r, "drive upload");
  if (!made.id || !GOOGLE_ID_RE.test(made.id)) throw new Error("drive upload: no id");
  const slug = `drive_${fileName.slice(5)}`.slice(0, 60).replace(/_+$/, "");
  await ctx.putValue(slug, f.fileName, made.id);
  return { stored: [], summary: `Saved ${fileName} in Google Drive as a new file. Its Drive id is session.${slug}.` };
}

// D-rev-conn-fix: a file in the user's own top folder is private (prepare, no Yes); a folder may be shared with
// other people, so saving into one is a send (the approve card first, D-cc2).
const upload: ConnectorTool<{ file: string }> = {
  name: "google-drive.upload",
  description: "Save a file of this chat (file: file.x) as a new file in the top level of the user's own Google Drive (private; for a folder use google-drive.upload_to_folder). Saves its Drive id as session.drive_<x>.",
  kind: "prepare",
  input: z.strictObject({ file: zFileName }),
  run: (ctx, input) => uploadTo(ctx, input),
};

const uploadToFolder: ConnectorTool<{ file: string; folder: string }> = {
  name: "google-drive.upload_to_folder",
  description: "Save a file of this chat (file: file.x) as a new file in a Drive folder (folder: session.drive_<n> of a folder). People the folder is shared with can see it, so the user says yes first. Saves its Drive id as session.drive_<x>.",
  kind: "send",
  sendWhat: "the file into the folder",
  input: z.strictObject({ file: zFileName, folder: zDriveRef }),
  run: (ctx, input) => uploadTo(ctx, input),
};

const readRange: ConnectorTool<{ sheet: string; tab?: string; range: string }> = {
  name: "google-drive.sheets.read_range",
  description: "Read a range of a Google Sheet (sheet: session.drive_<n>; tab: optional tab name; range: A1 range like A1:D20). Saves it as the CSV file file.drive_<n>_range.",
  kind: "read",
  input: z.strictObject({ sheet: zDriveRef, tab: zTab, range: zRange }),
  async run(ctx, input) {
    const slug = slugOf(input.sheet);
    const id = await idOf(ctx.getValue?.bind(ctx), `session.${slug}`);
    if (!id) return { stored: [], summary: `There is no sheet session.${slug}. List the files first.` };
    const q = new URLSearchParams({ majorDimension: "ROWS", valueRenderOption: "FORMATTED_VALUE" });
    const r = await okJson<{ values?: unknown[][] }>(
      await ctx.authFetch(`${SHEETS_API}/spreadsheets/${id}/values/${encodeURIComponent(a1Of(input.tab, input.range))}?${q}`), "sheets read");
    const rows = (r.values ?? []).filter(Array.isArray);
    if (!rows.length) return { stored: [], summary: "That range is empty. Nothing was saved." };
    const name = `file.${slug.slice(0, 54)}_range`;
    try {
      await ctx.putFile(name, `sheet ${input.range.replace(":", "-")}.csv`, "text/csv", Buffer.from(toCsv(rows), "utf8"));
    } catch (e) {
      if (e instanceof UploadError) return { stored: [], summary: "That range is larger than 10 MB. Read a smaller range." };
      throw e;
    }
    const cols = Math.max(...rows.map((x) => x.length));
    return { stored: [], summary: `Read ${plural(rows.length, "row")} and ${plural(cols, "column")} from the sheet; saved as ${name}.` };
  },
};

const MAX_ROWS = 5000;
const MAX_COLS = 100;
const appendRows: ConnectorTool<{ sheet: string; tab?: string; range: string; rows: string }> = {
  name: "google-drive.sheets.append_rows",
  description: "Add the rows of a CSV file of this chat (rows: file.x) under a range of a Google Sheet (sheet: session.drive_<n>; tab: optional; range: A1 range like A1:D1). The user says yes first.",
  kind: "send",
  sendWhat: "the rows",
  input: z.strictObject({ sheet: zDriveRef, tab: zTab, range: zRange, rows: zFileName }),
  async run(ctx, input) {
    const slug = slugOf(input.sheet);
    const id = await idOf(ctx.getValue?.bind(ctx), `session.${slug}`);
    if (!id) return { stored: [], summary: `There is no sheet session.${slug}.` };
    const fileName = input.rows.startsWith("file.") ? input.rows : `file.${input.rows}`;
    const f = await ctx.fileOf?.(fileName);
    if (!f) return { stored: [], summary: `There is no file ${fileName} in this chat.` };
    if (f.mime !== "text/csv") return { stored: [], summary: `${fileName} is not a CSV file. Only CSV rows can be added.` };
    const rows = parseCsv(Buffer.from(f.bytes).toString("utf8"));
    if (!rows.length) return { stored: [], summary: `${fileName} has no rows.` };
    if (rows.length > MAX_ROWS || rows.some((r) => r.length > MAX_COLS)) {
      return { stored: [], summary: `${fileName} is too large: at most ${MAX_ROWS} rows and ${MAX_COLS} columns.` };
    }
    // RAW: Google keeps each cell as text; a cell that starts with "=" is not run as a formula.
    const q = new URLSearchParams({ valueInputOption: "RAW", insertDataOption: "INSERT_ROWS" });
    await okJson<unknown>(await ctx.authFetch(`${SHEETS_API}/spreadsheets/${id}/values/${encodeURIComponent(a1Of(input.tab, input.range))}:append?${q}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ majorDimension: "ROWS", values: rows }),
    }), "sheets append");
    return { stored: [], summary: `Added ${plural(rows.length, "row")} to the sheet.` };
  },
};

export const DRIVE_TOOLS = [list, download, upload, uploadToFolder, readRange, appendRows] as unknown as ConnectorTool[];
registerTools("google-drive", DRIVE_TOOLS);
