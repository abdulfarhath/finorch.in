/**
 * Upload progress chips for the chat (SPEC-2 §3.4 f, from VCFO Suite `DropProgress.tsx` `UploadList`): one entry per
 * file the chat is sending, its bytes and its end state. Pure, so `UploadChips` and its test share it.
 * Only the file's own name and size are kept here (what the user picked); never its contents.
 */
export type UploadStatus = "sending" | "done" | "failed";
export type Upload = { id: string; name: string; loaded: number; total: number; status: UploadStatus; error?: string };

export type UploadEvent =
  | { type: "add"; id: string; name: string; total: number }
  | { type: "progress"; id: string; loaded: number }
  | { type: "done"; id: string }
  | { type: "failed"; id: string; error: string }
  | { type: "clear" };

/** Words of the chips. Kept here because `terms.ts` belongs to the main lane (fix_plan header). */
export const UPLOAD_WORDS = {
  list: "Files being sent",
  sent: "sent",
  notSent: "not sent.",
} as const;

export function uploadsReducer(s: Upload[], e: UploadEvent): Upload[] {
  if (e.type === "clear") return s.filter((u) => u.status === "sending");
  if (e.type === "add") {
    if (s.some((u) => u.id === e.id)) return s;
    return [...s, { id: e.id, name: e.name, loaded: 0, total: Math.max(0, e.total), status: "sending" }];
  }
  const i = s.findIndex((u) => u.id === e.id);
  const u = s[i];
  if (!u || u.status !== "sending") return s;
  let next: Upload;
  if (e.type === "progress") next = { ...u, loaded: Math.min(u.total, Math.max(u.loaded, e.loaded)) };
  else if (e.type === "done") next = { ...u, loaded: u.total, status: "done" };
  else next = { ...u, status: "failed", error: e.error };
  return s.map((x, j) => (j === i ? next : x));
}

/** 0 to 100; a done file is 100 even when its size was 0. */
export function percentOf(u: Upload): number {
  if (u.status === "done") return 100;
  return u.total > 0 ? Math.round((u.loaded / u.total) * 100) : 0;
}

/** The chip's words, also its accessible name. */
export function chipText(u: Upload): string {
  if (u.status === "done") return `${u.name}: ${UPLOAD_WORDS.sent}`;
  if (u.status === "failed") return `${u.name}: ${UPLOAD_WORDS.notSent}${u.error ? ` ${u.error}` : ""}`;
  return `${u.name}: ${percentOf(u)}%`;
}
