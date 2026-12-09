/**
 * Read side of the Files page (FX8.5, Files.html): session files (uploads) and run evidence (receipts, downloads,
 * masked screenshots) across the user's sessions. Tx from `withRequestUser` (RLS). File metadata only: session
 * values are never read here (R2, R3).
 */
import { and, desc, eq, evidence, inArray, isNotNull, isNull, listStoredFiles, runs, sessionFiles, skills, sql, storedFiles, workSessions, type Tx } from "@orchesh/db";

export const FILE_FILTERS = ["all", "uploads", "receipts", "evidence", "kept"] as const;
export type FileFilter = (typeof FILE_FILTERS)[number];

type FileKind = "upload" | "receipt" | "download" | "screenshot" | "kept";
/** upload = session_files (opened through GET /api/sessions/:id/files/:fileId); evidence = /api/files/evidence/:id. */
/** stored = stored_files (feature #8), opened through /api/stored-files/:id. */
type FileSource = "upload" | "evidence" | "stored";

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
  /** stored files only: the owner's client label (client_ref). */
  clientRef?: string | null;
};

// shortcut: newest 200 of each source, merged in JS, no paging — upgrade: one union query with keyset paging
const FILES_LIMIT = 200;

/**
 * `subagentId` (History page, loop 9.9): only evidence of that subagent's runs. Uploads belong to a piece of work,
 * not to one subagent, so they are left out then.
 */
export async function loadFiles(tx: Tx, filter: FileFilter, opts: { subagentId?: string; clientRef?: string } = {}): Promise<FileRow[]> {
  const out: FileRow[] = [];
  // Feature #8: kept files (downloads and picked files). Not in a skill's history (that page opens evidence only).
  if (!opts.subagentId && (filter === "all" || filter === "kept")) {
    const rows = await listStoredFiles(tx, { clientRef: opts.clientRef, limit: FILES_LIMIT });
    const sess = rows.length
      ? await tx.select({ runId: runs.id, sessionId: workSessions.id, sessionTitle: workSessions.title }).from(runs)
        .innerJoin(workSessions, eq(workSessions.id, runs.sessionId)).where(inArray(runs.id, [...new Set(rows.flatMap((r) => (r.runId ? [r.runId] : [])))]))
      : [];
    const byRun = new Map(sess.map((x) => [x.runId, x]));
    for (const r of rows) {
      const s = r.runId ? byRun.get(r.runId) : undefined;
      out.push({ id: r.id, source: "stored", kind: "kept", fileName: r.name, size: r.size, at: r.createdAt, runId: r.runId, clientRef: r.clientRef,
        sessionId: s?.sessionId ?? "", sessionTitle: s?.sessionTitle ?? "" });
    }
  }
  if (!opts.subagentId && !opts.clientRef && (filter === "all" || filter === "uploads")) {
    const rows = await tx.select({
      id: sessionFiles.id, fileName: sessionFiles.fileName, size: sessionFiles.size, at: sessionFiles.createdAt,
      sessionId: workSessions.id, sessionTitle: workSessions.title,
    }).from(sessionFiles).innerJoin(workSessions, eq(workSessions.id, sessionFiles.sessionId))
      .orderBy(desc(sessionFiles.createdAt)).limit(FILES_LIMIT);
    for (const r of rows) out.push({ ...r, source: "upload", kind: "upload", runId: null });
  }
  if (filter !== "uploads" && filter !== "kept" && !opts.clientRef) {
    const kinds = filter === "receipts" ? (["receipt", "download"] as const)
      : filter === "evidence" ? (["screenshot"] as const) : (["receipt", "download", "screenshot"] as const);
    const rows = await tx.select({
      id: evidence.id, kind: evidence.kind, at: evidence.createdAt, runId: evidence.runId, sessionId: workSessions.id, sessionTitle: workSessions.title,
    }).from(evidence).innerJoin(runs, eq(runs.id, evidence.runId)).innerJoin(workSessions, eq(workSessions.id, runs.sessionId))
      .leftJoin(skills, eq(skills.id, runs.skillId))
      // M1: a kept download is listed once, as the stored file; its evidence twin (live or deleted) is not listed.
      .where(and(inArray(evidence.kind, [...kinds]), opts.subagentId ? eq(skills.subagentId, opts.subagentId) : undefined,
        sql`not exists (select 1 from stored_files sf where sf.evidence_id = ${evidence.id})`))
      .orderBy(desc(evidence.createdAt)).limit(FILES_LIMIT);
    // shortcut: evidence size is not stored (only the blob has it) — upgrade: add a size column when evidence is written (FX7.4)
    for (const r of rows) out.push({ ...r, fileName: null, size: null, source: "evidence" });
  }
  return out.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, FILES_LIMIT);
}

/** Client labels in use on live kept files (for the Files page client filter). RLS: this user's only. */
export async function loadClientRefs(tx: Tx): Promise<string[]> {
  const rows = await tx.selectDistinct({ c: storedFiles.clientRef }).from(storedFiles)
    .where(and(isNull(storedFiles.deletedAt), isNotNull(storedFiles.clientRef))).orderBy(storedFiles.clientRef).limit(100);
  return rows.map((r) => r.c).filter((c): c is string => !!c);
}
