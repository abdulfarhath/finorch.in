/**
 * #6 LOOP OVER A LIST (lane listloop, 8 Dec 2026): "for each client in clients.xlsx, download GSTR-2B".
 *
 *   offerList  — the owner's sheet (a session file of THIS user, RLS + key prefix) is parsed by code; the model sees only the
 *                R2-safe header words and the skill's value names (list/map.ts) and returns a column map that code checks.
 *                A `list_runs` row (status ready) + one `list_rows` row per data row (queued) + the list card ([Start]).
 *   startList  — [Start]: ready -> running.
 *   nextRow    — the next queued row runs as ONE replay run of the skill (the same start as [run it], with this row's cells
 *                as the run's own values, typed by code; R2). One row at a time (one tab); the card asks for it (list_next).
 *   rowRunChanged — the row follows its run (onRunStatus): done / failed / needs_you; a paused run pauses the list, a stopped
 *                run stops it. A failed row never stops the others unless the owner chose "stop if a row fails".
 *   controlList — pause / resume / stop of the list (and of its live run).
 *   resultCsv  — the owner's sheet + Status + Note per row (the download).
 *
 * The cap is the loop's own (REPEAT_MAX / repeatMax(free), engine/extend-types.ts): a longer sheet is refused, never clamped.
 * Every row is its own run, so every free-mode rule and every owner gate holds per row: a Pay or a government submit opens
 * that run's own gate (a Yes is bound to that run's gate id: it covers that row only), and a loop cover (engine/cover.ts) is
 * run-scoped, so it never carries from one row to the next.
 *
 * PRIVACY (R2): no cell value is stored in the list tables, put in a card, logged, audited or sent to a model. A row's
 * cells are read from the file when its run starts and go straight to `scopeRunValues` (run_values, encrypted).
 */
import {
  and, asc, eq, inArray, listRows, listRuns, loadVerifiedSkill, runs, sessionFiles, sql, subagents, type ListColumnMap, type ListRowStatus,
  type ListStatus, type Tx,
} from "@orchesh/db";
import { isSessionValueName, labelOfName, type RunStatus } from "@orchesh/shared";
import { blobStoreFromEnv } from "@orchesh/vault";
import { scanPii } from "@orchesh/ai-proxy";
import { createHash } from "node:crypto";
import { auditAs } from "../audit";
import { repeatMax } from "../engine/extend-types";
import { freeMode } from "../policy";
import { SHEET_MIMES } from "./sheet-mimes";
import type { ExtStart } from "../tell-extension";
import { LIST_TERMS as LIST_WORDS } from "@orchesh/shared";
import { mapColumns as mapColumnsAi, safeHeaders, type ColumnMap, type ValueItem } from "./map";
import { parseSheet, SheetError, toCsv, type Sheet } from "./sheet";

export { SHEET_MIMES };

/** The one run start a row uses (the chat's [run it] start with this row's values): injected by the chat actions. */
export type StartRow = (tx: Tx, user: { id: string }, chatId: string | null, o: { subagentId: string; order?: string; values: Record<string, string> }) => Promise<ExtStart | null>;
export type MapColumns = typeof mapColumnsAi;

type Refused = { ok: false; why: string };
const refused = (why: string): Refused => ({ ok: false, why });

/** The file name as the card shows it: a name that looks like personal data is not shown (the owner's own words, kept to the chat's rule). */
const shownName = (n: string): string => (scanPii([n]).length ? "the sheet" : n.slice(0, 200));

type ListFile = { id: string; sessionId: string; fileName: string; sha256: string; s3Key: string; mime: string };

/** A session file of THIS user that is a sheet. RLS hides another user's row; the key prefix is checked too (as the file view route does). */
async function sheetFile(tx: Tx, userId: string, fileId: string): Promise<ListFile | null> {
  const [f] = await tx.select({ id: sessionFiles.id, sessionId: sessionFiles.sessionId, fileName: sessionFiles.fileName, sha256: sessionFiles.sha256, s3Key: sessionFiles.s3Key, mime: sessionFiles.mime, userId: sessionFiles.userId })
    .from(sessionFiles).where(eq(sessionFiles.id, fileId)).limit(1);
  if (!f || f.userId !== userId || !f.s3Key.startsWith(`u/${userId}/`)) return null;
  return f;
}

/** Reads and parses the sheet. The bytes are checked against the pinned hash first (a replaced file is refused). */
async function readSheet(f: ListFile, pin?: string): Promise<Sheet | Refused> {
  if (!SHEET_MIMES.includes(f.mime)) return refused(LIST_WORDS.notSheet);
  if (pin && pin !== f.sha256) return refused(LIST_WORDS.fileChanged);
  const body = await blobStoreFromEnv().get(f.s3Key).catch(() => null);
  if (!body) return refused(LIST_WORDS.fileGone);
  if (createHash("sha256").update(body).digest("hex") !== (pin ?? f.sha256)) return refused(LIST_WORDS.fileChanged);
  try {
    return parseSheet(body, f.mime);
  } catch (e) {
    if (e instanceof SheetError) return refused(e.message);
    throw e;
  }
}

/** The `session.x` names (with labels) the skill's steps type or choose. A skill that does not verify gives none. */
export async function skillValueItems(tx: Tx, subagentId: string): Promise<{ skillOk: boolean; items: ValueItem[] }> {
  const { liveSkillId } = await import("../extend-flow");
  const skillId = await liveSkillId(tx, subagentId);
  if (!skillId) return { skillOk: false, items: [] };
  try {
    const sk = await tx.transaction((sp) => loadVerifiedSkill(sp, skillId)); // savepoint: a failure keeps the tx usable
    const out = new Map<string, string>();
    for (const st of sk.recipe.steps) {
      const v = st.op === "TYPE" || st.op === "SELECT" ? st.value : undefined;
      if (v && isSessionValueName(v) && !out.has(v)) out.set(v, (sk.fieldmap[v]?.label || st.target?.label[0] || labelOfName(v)).slice(0, 60));
    }
    return { skillOk: true, items: [...out].map(([name, label]) => ({ name, label })) };
  } catch {
    return { skillOk: false, items: [] };
  }
}

/** Code's own check of a stored map (it was checked when made; checked again before every row: fail closed). */
export function mapOk(map: unknown, width: number, items: readonly ValueItem[]): map is ColumnMap {
  if (!Array.isArray(map) || !map.length) return false;
  const names = new Set(items.map((i) => i.name));
  const cols = new Set<number>();
  const seen = new Set<string>();
  for (const e of map as unknown[]) {
    const m = e as { column?: unknown; name?: unknown };
    if (typeof m.column !== "number" || !Number.isInteger(m.column) || m.column < 0 || m.column >= width) return false;
    if (typeof m.name !== "string" || !names.has(m.name) || seen.has(m.name) || cols.has(m.column)) return false;
    cols.add(m.column);
    seen.add(m.name);
  }
  return true;
}

/** One row's values: the mapped cells, by value name. An empty cell gives nothing (the run asks, as for any missing value). */
export function rowValues(map: ListColumnMap, cells: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of map) {
    const v = (cells[m.column] ?? "").trim();
    if (v) out[m.name] = v;
  }
  return out;
}

export type Offer = { ok: true; listId: string; rows: number; fileName: string } | Refused;

/**
 * The owner named a sheet for a saved skill: parse, check the cap, map the columns (one model call: headers + names only),
 * then store the list (ready) and post the list card. Nothing runs before [Start].
 */
export async function offerList(
  tx: Tx, user: { id: string }, o: { chatId: string | null; subagentId: string; fileId: string; orderText?: string; sessionId?: string },
  deps: { mapColumns?: MapColumns; isValue?: (s: string) => boolean } = {},
): Promise<Offer> {
  const f = await sheetFile(tx, user.id, o.fileId);
  if (!f) return refused(LIST_WORDS.noFile);
  const [sub] = await tx.select({ id: subagents.id, name: subagents.name }).from(subagents).where(eq(subagents.id, o.subagentId)).limit(1);
  if (!sub) return refused(LIST_WORDS.noSkill);
  const sheet = await readSheet(f);
  if (!("headers" in sheet)) return sheet;
  const free = await freeMode(tx, user.id);
  const cap = repeatMax(free);
  if (sheet.rows.length > cap) return refused(LIST_WORDS.overCap(sheet.rows.length, cap));
  const { skillOk, items } = await skillValueItems(tx, o.subagentId);
  if (!skillOk) return refused(LIST_WORDS.noSkill);
  if (!items.length) return refused(LIST_WORDS.noValues);
  const isValue = deps.isValue ?? (await (await import("../memory/server")).valueCheck(tx));
  const headers = safeHeaders(sheet.headers, sheet.rows, isValue);
  const mapped = await (deps.mapColumns ?? mapColumnsAi)(tx, { userId: user.id, ...(o.sessionId ? { sessionId: o.sessionId } : {}) }, headers, items);
  if (!mapped.ok) return refused(mapped.why);
  if (!mapOk(mapped.map, headers.length, items)) return refused(LIST_WORDS.badMap); // fail closed, whatever map.ts returned
  const [list] = await tx.insert(listRuns).values({
    userId: user.id, chatId: o.chatId, sessionId: f.sessionId, subagentId: o.subagentId, fileId: f.id, fileName: shownName(f.fileName),
    fileSha256: f.sha256, headers, colMap: mapped.map, rowCount: sheet.rows.length, status: "ready",
    ...(o.orderText ? { orderText: o.orderText.replace(/\s+/g, " ").trim().slice(0, 500) } : {}),
  }).returning({ id: listRuns.id });
  await tx.insert(listRows).values(sheet.rows.map((_, idx) => ({ userId: user.id, listId: list!.id, idx, status: "queued" as const })));
  await auditAs(tx, { userId: user.id, actor: "user" }, "list.offer", list!.id, `subagent ${o.subagentId} · ${sheet.rows.length} rows · ${mapped.map.length} columns`);
  return { ok: true, listId: list!.id, rows: sheet.rows.length, fileName: shownName(f.fileName) };
}

type ListRow = typeof listRuns.$inferSelect;

async function lockList(tx: Tx, listId: string): Promise<ListRow | undefined> {
  const [l] = await tx.select().from(listRuns).where(eq(listRuns.id, listId)).for("update").limit(1);
  return l;
}

const setList = (tx: Tx, listId: string, status: ListStatus) => tx.update(listRuns).set({ status }).where(eq(listRuns.id, listId));

/** [Start] (or [Start, stop if a row fails]): a ready list runs. */
export async function startList(tx: Tx, user: { id: string }, listId: string, o: { stopOnFail?: boolean } = {}): Promise<{ ok: true } | Refused> {
  const l = await lockList(tx, listId);
  if (!l) return refused(LIST_WORDS.noList);
  if (l.status !== "ready") return refused(LIST_WORDS.started);
  await tx.update(listRuns).set({ status: "running", stopOnFail: !!o.stopOnFail }).where(eq(listRuns.id, listId));
  await auditAs(tx, { userId: user.id, actor: "user" }, "list.start", listId, o.stopOnFail ? "stop on fail" : "go on after a failed row");
  return { ok: true };
}

/** The owner's [Cancel] on a list that has not started: it becomes stopped (no row runs). */
export async function cancelList(tx: Tx, user: { id: string }, listId: string): Promise<{ ok: true } | Refused> {
  const l = await lockList(tx, listId);
  if (!l) return refused(LIST_WORDS.noList);
  if (l.status !== "ready") return refused(LIST_WORDS.started);
  await setList(tx, listId, "stopped");
  await auditAs(tx, { userId: user.id, actor: "user" }, "list.cancel", listId);
  return { ok: true };
}

const LIVE_ROW: readonly ListRowStatus[] = ["running", "needs_you"];

export type Next = { start?: ExtStart; status: string; ended?: true };

/**
 * The next queued row as one replay run. Nothing when the list is not running, or a row is still live (one at a time).
 * The last row done: the list is done. The file is read again for this row (pinned by hash) and the map checked again.
 */
export async function nextRow(tx: Tx, user: { id: string }, listId: string, startRow: StartRow): Promise<Next> {
  const l = await lockList(tx, listId);
  if (!l) return { status: LIST_WORDS.noList };
  if (l.status !== "running") return { status: LIST_WORDS.statusLine(l.status) };
  const rows = await tx.select({ id: listRows.id, idx: listRows.idx, status: listRows.status }).from(listRows).where(eq(listRows.listId, listId)).orderBy(asc(listRows.idx));
  if (rows.some((r) => LIVE_ROW.includes(r.status))) return { status: LIST_WORDS.busy };
  const row = rows.find((r) => r.status === "queued");
  if (!row) {
    await setList(tx, listId, "done");
    await auditAs(tx, { userId: user.id, actor: "system" }, "list.done", listId, countsLine(rows));
    return { status: LIST_WORDS.done, ended: true };
  }
  const stop = async (why: string): Promise<Next> => {
    await setList(tx, listId, "stopped");
    await auditAs(tx, { userId: user.id, actor: "system" }, "list.stop", listId, why.slice(0, 200));
    return { status: why, ended: true };
  };
  const f = await sheetFile(tx, user.id, l.fileId);
  if (!f) return stop(LIST_WORDS.fileGone);
  const sheet = await readSheet(f, l.fileSha256);
  if (!("headers" in sheet)) return stop(sheet.why);
  if (sheet.rows.length !== l.rowCount) return stop(LIST_WORDS.fileChanged);
  const { skillOk, items } = await skillValueItems(tx, l.subagentId);
  if (!skillOk) return stop(LIST_WORDS.noSkill);
  if (!mapOk(l.colMap, l.headers.length, items)) return stop(LIST_WORDS.skillChanged);
  const values = rowValues(l.colMap, sheet.rows[row.idx]!);
  const start = await startRow(tx, user, l.chatId, { subagentId: l.subagentId, ...(l.orderText ? { order: l.orderText } : {}), values });
  if (!start) {
    await tx.update(listRows).set({ status: "failed", note: LIST_WORDS.notStarted }).where(eq(listRows.id, row.id));
    await setList(tx, listId, "paused");
    return { status: LIST_WORDS.notStarted };
  }
  await tx.update(listRows).set({ status: "running", runId: start.run_id, note: null }).where(eq(listRows.id, row.id));
  await auditAs(tx, { userId: user.id, actor: "system" }, "list.row", listId, `row ${row.idx + 1} · run ${start.run_id}`);
  return { start, status: LIST_WORDS.rowStarted(row.idx + 1, l.rowCount) };
}

const countsLine = (rows: readonly { status: ListRowStatus }[]) =>
  (["done", "failed", "needs_you", "running", "queued"] as const).map((s) => `${s} ${rows.filter((r) => r.status === s).length}`).join(" · ");

/** A run's status as its row's status (undefined = the row keeps its status). */
export function rowStatusOf(status: RunStatus): ListRowStatus | undefined {
  switch (status) {
    case "queued": case "running": return "running";
    case "waiting_human": case "ready_to_submit": case "needs_repair": return "needs_you";
    case "done": return "done";
    case "failed": case "stopped": return "failed";
    default: return undefined; // paused: the row stays running, the list pauses
  }
}

/**
 * The row of a run follows the run (call under the run owner's RLS). A failed row stops the list only when the owner chose
 * that; a stopped run stops the list (the owner said stop); a paused run pauses it and a resumed run resumes it.
 */
export async function rowRunChanged(tx: Tx, runId: string, status: RunStatus): Promise<{ listId: string; list: ListStatus; row: ListRowStatus } | null> {
  const [row] = await tx.select({ id: listRows.id, listId: listRows.listId, status: listRows.status, idx: listRows.idx }).from(listRows).where(eq(listRows.runId, runId)).limit(1);
  if (!row) return null;
  const l = await lockList(tx, row.listId);
  if (!l) return null;
  const next = rowStatusOf(status);
  let list = l.status;
  if (next && next !== row.status && row.status !== "done" && row.status !== "failed") {
    const note = status === "failed" ? LIST_WORDS.rowFailed : status === "stopped" ? LIST_WORDS.rowStopped : null;
    await tx.update(listRows).set({ status: next, note }).where(eq(listRows.id, row.id));
  }
  if (status === "paused" && list === "running") list = "paused";
  else if ((status === "running" || status === "waiting_human") && list === "paused") list = "running";
  else if (status === "stopped" && (list === "running" || list === "paused")) list = "stopped";
  else if (status === "failed" && l.stopOnFail && list === "running") list = "stopped";
  if (list !== l.status) {
    await setList(tx, l.id, list);
    await auditAs(tx, { userId: l.userId, actor: "system" }, `list.${list === "running" ? "resume" : list === "paused" ? "pause" : "stop"}`, l.id, `row ${row.idx + 1} run ${status}`);
  }
  if (list === "running" && (next === "done" || next === "failed")) {
    const left = await tx.select({ n: sql<number>`count(*)::int` }).from(listRows).where(and(eq(listRows.listId, l.id), inArray(listRows.status, ["queued", "running", "needs_you"])));
    if (!(left[0]?.n ?? 0)) {
      list = "done";
      await setList(tx, l.id, "done");
      await auditAs(tx, { userId: l.userId, actor: "system" }, "list.done", l.id);
    }
  }
  return { listId: l.id, list, row: next ?? row.status };
}

export type ListControl = "pause" | "resume" | "stop";

/**
 * The owner's pause / resume / stop of the list. The live row's run gets the same control (returned for the caller to apply
 * with controlRun, so its gate / cover / audit rules are the run's own). Resume of a list between rows: the next row comes
 * from list_next.
 */
export async function controlList(tx: Tx, user: { id: string }, listId: string, action: ListControl): Promise<{ ok: true; status: ListStatus; run?: { id: string; status: RunStatus } } | Refused> {
  const l = await lockList(tx, listId);
  if (!l) return refused(LIST_WORDS.noList);
  const want: ListStatus = action === "pause" ? "paused" : action === "stop" ? "stopped" : "running";
  const from: readonly ListStatus[] = action === "pause" ? ["running"] : action === "resume" ? ["paused", "stopped"] : ["running", "paused", "ready"];
  if (l.status === want) return { ok: true, status: want };
  if (!from.includes(l.status)) return refused(LIST_WORDS.statusLine(l.status));
  if (action === "resume" && l.status === "stopped") {
    const [q] = await tx.select({ id: listRows.id }).from(listRows).where(and(eq(listRows.listId, listId), eq(listRows.status, "queued"))).limit(1);
    if (!q) return refused(LIST_WORDS.nothingLeft);
  }
  await setList(tx, listId, want);
  await auditAs(tx, { userId: user.id, actor: "user" }, `list.${action}`, listId);
  const [live] = await tx.select({ runId: listRows.runId }).from(listRows).where(and(eq(listRows.listId, listId), inArray(listRows.status, [...LIVE_ROW]))).limit(1);
  if (!live?.runId) return { ok: true, status: want };
  const [r] = await tx.select({ id: runs.id, status: runs.status }).from(runs).where(eq(runs.id, live.runId)).limit(1);
  return { ok: true, status: want, ...(r ? { run: r } : {}) };
}

export type ListFacts = {
  name: string; fileName: string; status: ListStatus; stopOnFail: boolean; total: number;
  counts: Record<ListRowStatus, number>;
  /** Up to LIST_ROWS_SHOWN rows, in order: number (1-based), status and a code note (never a cell). */
  rows: { no: number; status: ListRowStatus; note: string | null; runId: string | null }[];
  /** The column map in words: header words (R2-safe) -> the value's label. */
  map: { header: string; label: string }[];
  /** The card should ask for the next row now (running, no live row, a queued row left). */
  wantsNext: boolean;
  /** How many rows have ended (the card's key for its one next-row ask). */
  ended: number;
};

export const LIST_ROWS_SHOWN = 200;

/** The facts of the list card (labels, counts and statuses only). RLS: another user's list is null. */
export async function listFacts(tx: Tx, listId: string): Promise<ListFacts | null> {
  const [l] = await tx.select({ l: listRuns, name: subagents.name }).from(listRuns).innerJoin(subagents, eq(subagents.id, listRuns.subagentId))
    .where(eq(listRuns.id, listId)).limit(1);
  if (!l) return null;
  const rows = await tx.select({ idx: listRows.idx, status: listRows.status, note: listRows.note, runId: listRows.runId }).from(listRows)
    .where(eq(listRows.listId, listId)).orderBy(asc(listRows.idx));
  const counts = { queued: 0, running: 0, done: 0, failed: 0, needs_you: 0 } as Record<ListRowStatus, number>;
  for (const r of rows) counts[r.status] += 1;
  const { items } = await skillValueItems(tx, l.l.subagentId);
  const labelOf = new Map(items.map((i) => [i.name, i.label]));
  return {
    name: l.name.slice(0, 80), fileName: l.l.fileName.slice(0, 120), status: l.l.status, stopOnFail: l.l.stopOnFail, total: rows.length, counts,
    rows: rows.slice(0, LIST_ROWS_SHOWN).map((r) => ({ no: r.idx + 1, status: r.status, note: r.note, runId: r.runId })),
    map: l.l.colMap.map((m) => ({ header: (l.l.headers[m.column] ?? "").slice(0, 60), label: (labelOf.get(m.name) ?? labelOfName(m.name)).slice(0, 60) })),
    wantsNext: l.l.status === "running" && counts.running + counts.needs_you === 0 && counts.queued > 0,
    ended: counts.done + counts.failed,
  };
}

/** The result as CSV: the owner's own sheet (header row + cells) + Row, Status, Note. Only for the list's owner (RLS + key prefix). */
export async function resultCsv(tx: Tx, userId: string, listId: string): Promise<{ ok: true; name: string; body: string } | Refused> {
  const [l] = await tx.select().from(listRuns).where(eq(listRuns.id, listId)).limit(1);
  if (!l || l.userId !== userId) return refused(LIST_WORDS.noList);
  const f = await sheetFile(tx, userId, l.fileId);
  if (!f) return refused(LIST_WORDS.fileGone);
  const sheet = await readSheet(f, l.fileSha256);
  if (!("headers" in sheet)) return sheet;
  if (sheet.rows.length !== l.rowCount) return refused(LIST_WORDS.fileChanged);
  const rows = await tx.select({ idx: listRows.idx, status: listRows.status, note: listRows.note }).from(listRows).where(eq(listRows.listId, listId)).orderBy(asc(listRows.idx));
  const by = new Map(rows.map((r) => [r.idx, r]));
  const head = [...sheet.headers, LIST_WORDS.csv.row, LIST_WORDS.csv.status, LIST_WORDS.csv.note];
  const body = toCsv(head, sheet.rows.map((cells, idx) => [...cells, String(idx + 1), LIST_WORDS.rowStatus[by.get(idx)?.status ?? "queued"], by.get(idx)?.note ?? ""]));
  const base = l.fileName.replace(/\.[A-Za-z0-9]{1,5}$/, "").replace(/[^A-Za-z0-9 _-]/g, "").trim().slice(0, 60) || "list";
  return { ok: true, name: `${base} result.csv`, body };
}
