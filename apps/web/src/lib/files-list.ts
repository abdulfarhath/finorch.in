/**
 * Read side of the Files page (FX8.5, Files.html): session files (uploads) and run evidence (receipts, downloads,
 * masked screenshots) across the user's sessions. Tx from `withRequestUser` (RLS). File metadata only: session
 * values are never read here (R2, R3).
 */
import { and, desc, eq, evidence, inArray, runs, sessionFiles, skills, workSessions, type Tx } from "@orchesh/db";

export const FILE_FILTERS = ["all", "uploads", "receipts", "evidence"] as const;
export type FileFilter = (typeof FILE_FILTERS)[number];

export type FileKind = "upload" | "receipt" | "download" | "screenshot";
/** upload = session_files (opened through GET /api/sessions/:id/files/:fileId); evidence = /api/files/evidence/:id. */
export type FileSource = "upload" | "evidence";

export type FileRow = {
  id: string;
  source: FileSource;
  kind: FileKind;
  /** File name the user gave (uploads) or null (evidence: named by kind + run). */
  fileName: string | null;
  sessionId: string;
  sessionTitle: string;
  runId: string | null;
  size: number | null;
  at: Date;
};

// shortcut: newest 200 of each source, merged in JS, no paging — upgrade: one union query with keyset paging
export const FILES_LIMIT = 200;

/**
 * `subagentId` (History page, loop 9.9): only evidence of that subagent's runs. Uploads belong to a piece of work,
 * not to one subagent, so they are left out then.
 */
export async function loadFiles(tx: Tx, filter: FileFilter, opts: { subagentId?: string } = {}): Promise<FileRow[]> {
  const out: FileRow[] = [];
  if (!opts.subagentId && (filter === "all" || filter === "uploads")) {
    const rows = await tx.select({
      id: sessionFiles.id, fileName: sessionFiles.fileName, size: sessionFiles.size, at: sessionFiles.createdAt,
      sessionId: workSessions.id, sessionTitle: workSessions.title,
    }).from(sessionFiles).innerJoin(workSessions, eq(workSessions.id, sessionFiles.sessionId))
      .orderBy(desc(sessionFiles.createdAt)).limit(FILES_LIMIT);
    for (const r of rows) out.push({ ...r, source: "upload", kind: "upload", runId: null });
  }
  if (filter !== "uploads") {
    const kinds = filter === "receipts" ? (["receipt", "download"] as const)
      : filter === "evidence" ? (["screenshot"] as const) : (["receipt", "download", "screenshot"] as const);
    const rows = await tx.select({
      id: evidence.id, kind: evidence.kind, at: evidence.createdAt, runId: evidence.runId, sessionId: workSessions.id, sessionTitle: workSessions.title,
    }).from(evidence).innerJoin(runs, eq(runs.id, evidence.runId)).innerJoin(workSessions, eq(workSessions.id, runs.sessionId))
      .leftJoin(skills, eq(skills.id, runs.skillId))
      .where(and(inArray(evidence.kind, [...kinds]), opts.subagentId ? eq(skills.subagentId, opts.subagentId) : undefined))
      .orderBy(desc(evidence.createdAt)).limit(FILES_LIMIT);
    // shortcut: evidence size is not stored (only the blob has it) — upgrade: add a size column when evidence is written (FX7.4)
    for (const r of rows) out.push({ ...r, fileName: null, size: null, source: "evidence" });
  }
  return out.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, FILES_LIMIT);
}
