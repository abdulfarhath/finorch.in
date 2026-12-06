/**
 * C3a TallyPrime (D-157), browser side: the app page talks to the extension (externally_connectable, CONTRACT.md §3)
 * and, for an export, uploads the CSV into the work session's files through the normal upload route.
 *
 * R2/R3: the CSV holds real names and money values. It goes from the extension to THIS page and on to the user's own
 * session files (POST /api/sessions/:id/files, signed in, RLS). `exportTallyToSession` returns only the file name,
 * the row count and the column names: that summary is all the AI or the chat may ever get (`tallySummaryLine`).
 */
import {
  TALLY_TERMS, type TallyError, type TallyExport, zTallyExport, zTallyExportReply, zTallyTestReply,
} from "@orchesh/shared";

type SendMessage = (id: string, msg: unknown) => Promise<unknown>;
/** The browser's runtime by default; tests pass their own. */
const defaultSend = (): SendMessage | undefined => (globalThis as { chrome?: { runtime?: { sendMessage?: SendMessage } } }).chrome?.runtime?.sendMessage;

export type TallyLinkError = TallyError | "no_extension";
export type TallyConnect = { ok: true; companies: number } | { ok: false; error: TallyLinkError };

async function ask(extensionId: string | null, msg: unknown, send = defaultSend()): Promise<unknown> {
  if (!extensionId || !send) return undefined;
  try {
    return await send(extensionId, msg);
  } catch {
    return undefined;
  }
}

/** [connect]: the extension asks for its Tally permission when it is missing, then tests the link. */
export async function connectTally(extensionId: string | null, send?: SendMessage): Promise<TallyConnect> {
  const r = zTallyTestReply.safeParse(await ask(extensionId, { t: "tally_test" }, send ?? defaultSend()));
  return r.success ? r.data : { ok: false, error: "no_extension" };
}

/** Plain words for a connect result (TALLY_TERMS). */
export const tallyConnectLine = (r: TallyConnect): string => (r.ok ? TALLY_TERMS.ok(r.companies) : TALLY_TERMS.error[r.error]);

/** What an export tells the AI and the chat. Never a value. */
export type TallyExportSummary = { name: string; rows: number; columns: string[] };
export type TallyExportResult = { ok: true; summary: TallyExportSummary } | { ok: false; error: TallyLinkError | "upload_failed" };

type Upload = (sessionId: string, name: string, file: File) => Promise<boolean>;
/** POST /api/sessions/:id/files (the chat's own upload route): `name` = the value name the AI sees. */
const defaultUpload: Upload = async (sessionId, name, file) => {
  const form = new FormData();
  form.set("name", name);
  form.set("file", file);
  const r = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/files`, { method: "POST", body: form }).catch(() => null);
  return !!r?.ok;
};

/**
 * THE SEAM for the brain tool (C1 tool interface, later): the chat client runs this when the AI asks for Tally data,
 * and hands back to the AI only `tallySummaryLine(summary)`. One read-only export, saved as a session file.
 */
export async function exportTallyToSession(
  extensionId: string | null,
  sessionId: string,
  req: Omit<TallyExport, "t">,
  deps: { send?: SendMessage; upload?: Upload } = {},
): Promise<TallyExportResult> {
  const msg = zTallyExport.safeParse({ t: "tally_export", ...req });
  if (!msg.success) return { ok: false, error: "bad_reply" };
  const r = zTallyExportReply.safeParse(await ask(extensionId, msg.data, deps.send ?? defaultSend()));
  if (!r.success) return { ok: false, error: "no_extension" };
  if (!r.data.ok) return r.data;
  const f = r.data.file;
  const file = new File([f.csv], f.file_name, { type: "text/csv" });
  if (!(await (deps.upload ?? defaultUpload)(sessionId, f.name, file))) return { ok: false, error: "upload_failed" };
  return { ok: true, summary: { name: f.name, rows: f.rows, columns: [...f.columns] } };
}

/** The one line the AI may read about an export. */
export const tallySummaryLine = (s: TallyExportSummary) => TALLY_TERMS.saved(s.name, s.rows, s.columns);
