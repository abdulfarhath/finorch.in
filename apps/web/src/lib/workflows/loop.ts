/**
 * #5 WORKFLOWS loop block (D-integ-wf, decided by cloud integrator, 9 Dec 2026): "for each row of `over`, run the skill".
 * It runs on lane/listloop's driver (lib/list/driver.ts), so a workflow loop and a chat list are the same thing:
 *
 *   run     `over` must be a table file (`file.x`, CSV / XLSX) in the workflow's work session (an upload, a skill's
 *           download, or an extract block's table). offerList parses it, checks listloop's cap (refused, never clamped),
 *           the skill's typed value names and the column map, and stores a list_runs row; the column map is made by CODE
 *           here (`itemColumn`: the only column, or the one whose header is named like the item), never by a model.
 *           startList (stop on a failed row = the block's onFail "stop"), then nextRow starts row 1 as ONE replay run.
 *   finish  the row's run ended: nextRow brings the row up to date and starts the next row (the engine waits for it:
 *           `{ more }`), or the list ended: the block's outcome from the rows (all done = done, a stopped run = stopped,
 *           else failed with counts).
 *
 * R2: a cell goes from the file to `scopeRunValues` (run_values, encrypted) by code only, through listloop's nextRow; no
 * cell is put in a note, a log, an audit row or a prompt. Every row is a normal skill run: free mode, D-cc2 and every owner
 * gate (Pay, government submit, OTP, captcha, card / PIN, DSC / EVC) apply to it unchanged.
 */
import { and, eq, inArray, listRows, listRuns, runs, sessionFile, sql, type Tx } from "@orchesh/db";
import { LIST_TERMS, WORKFLOW_BLOCK_TERMS as T, WORKFLOW_TERMS, isSessionFileName, type WorkflowBlock } from "@orchesh/shared";
import { controlList, nextRow, offerList, rowRunChanged, startList, type MapColumns, type StartRow } from "../list/driver";
import type { ColumnMap } from "../list/map";
import type { ExtStart } from "../tell-extension";
import { readInputs, startSkillRun } from "./skill-run";
import type { BlockExecutor, BlockResult, FinishResult, WorkflowCtx, WorkflowScope } from "./types";

type LoopBlock = Extract<WorkflowBlock, { kind: "loop" }>;

const failed = (note: string): BlockResult => ({ kind: "ended", outcome: "failed", note: note.slice(0, 300) });

/** `session.gstin` -> `gstin`; a header "GSTIN No." -> `gstin_no`. */
const tail = (name: string) => name.replace(/^(session|file)\./, "");
const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

/**
 * The column that holds the item (code only, no model, no word list): a one-column table's only column, else the ONE column
 * whose header reads as one of `names` (`session.client_name` matches "Client name"). null = none or more than one.
 * The headers are listloop's R2-safe headers (a header that looks like a value is already "Column N").
 */
export function itemColumn(headers: readonly string[], names: readonly string[]): number | null {
  if (headers.length === 1) return 0;
  const want = new Set(names.map(tail));
  const hits = headers.map((h, i) => (want.has(norm(h)) ? i : -1)).filter((i) => i >= 0);
  return hits.length === 1 ? hits[0]! : null;
}

/** The skill parameter the item goes to (exactly one input maps to `itemAs`). */
export function itemParam(block: Pick<LoopBlock, "inputs" | "itemAs">): { ok: true; param: string } | { ok: false; note: string } {
  const ps = Object.entries(block.inputs).filter(([, from]) => from === block.itemAs).map(([p]) => p);
  if (ps.length === 0) return { ok: false, note: T.loopNoItemInput(block.itemAs) };
  if (ps.length > 1 || isSessionFileName(ps[0]!)) return { ok: false, note: T.loopOneItemInput(block.itemAs) };
  return { ok: true, param: ps[0]! };
}

/** The start of one row: the block's other inputs + the row's cell (listloop's `values`), as one skill run. */
function rowStarter(ctx: WorkflowCtx, block: LoopBlock, constants: Record<string, string>, why: { note?: string }): StartRow {
  return async (tx, _user, _chatId, o) => {
    const r = await startSkillRun(tx, ctx, { subagentId: o.subagentId, label: block.label, values: { ...constants, ...o.values }, blockId: block.id });
    if (!r.ok) {
      why.note = r.note;
      return null;
    }
    return { run_id: r.start.run_id, mode: r.start.mode as ExtStart["mode"], ...(r.start.start_url ? { start_url: r.start.start_url } : {}), ...(r.start.title ? { title: r.start.title } : {}) };
  };
}

/** The other inputs (not the item) once more for the next row: read from the scope by name, as at the start. */
async function constantsOf(tx: Tx, ctx: WorkflowCtx, block: LoopBlock, scope: WorkflowScope) {
  return readInputs(tx, ctx, block.inputs, scope, block.itemAs);
}

/** The list ended (or cannot go on): the block's outcome from its rows. Counts only. */
async function outcomeOfList(tx: Tx, ctx: WorkflowCtx, listId: string, why: { note?: string }): Promise<{ outcome: "done" | "failed" | "stopped"; note: string }> {
  const [l] = await tx.select({ status: listRuns.status, total: listRuns.rowCount }).from(listRuns).where(eq(listRuns.id, listId)).limit(1);
  if (!l) return { outcome: "failed", note: T.loopStopped };
  if (l.status === "running" || l.status === "paused") {
    // A row could not start (a refused value, a skill due to be learned again, a run that ended before it began): the list is
    // stopped, so nothing runs behind the workflow's back, and the block fails with the reason.
    await controlList(tx, { id: ctx.userId }, listId, "stop");
    return { outcome: "failed", note: T.loopNotStarted(why.note ?? "it was not taken by a browser.") };
  }
  const rows = await tx.select({ status: listRows.status, run: runs.status }).from(listRows).leftJoin(runs, eq(runs.id, listRows.runId)).where(eq(listRows.listId, listId));
  const bad = rows.filter((r) => r.status !== "done").length;
  if (l.status === "done" && bad === 0) return { outcome: "done", note: T.loopDone(l.total) };
  if (rows.some((r) => r.run === "stopped")) return { outcome: "stopped", note: T.loopStopped };
  return { outcome: "failed", note: T.loopSomeFailed(bad, l.total) };
}

/** The next row, or the end. */
async function step(tx: Tx, ctx: WorkflowCtx, block: LoopBlock, listId: string, constants: Record<string, string>): Promise<Exclude<FinishResult, { hold: string }>> {
  const why: { note?: string } = {};
  const next = await nextRow(tx, { id: ctx.userId }, listId, rowStarter(ctx, block, constants, why));
  if (next.start) {
    const [n] = await tx.select({ done: sql<number>`count(*) filter (where ${listRows.status} in ('done', 'failed'))::int`, total: sql<number>`count(*)::int` })
      .from(listRows).where(eq(listRows.listId, listId));
    return { more: [next.start.run_id], note: T.loopRow((n?.done ?? 0) + 1, n?.total ?? 0) };
  }
  return outcomeOfList(tx, ctx, listId, why);
}

/** Tests: the column map function given to offerList (code, never a model). */
export const codeMap = (block: LoopBlock, param: string): MapColumns => async (_tx, _ctx, headers) => {
  const col = itemColumn(headers, [block.itemAs, param]);
  if (col === null) return { ok: false, why: T.loopNoColumn(block.itemAs) };
  const map: ColumnMap = [{ column: col, name: param }];
  return { ok: true, map };
};

export const loopExecutor: BlockExecutor<LoopBlock> = {
  async run(tx, ctx, block, scope) {
    if (block.outputs.length) return failed(T.loopNoOutputs);
    // shortcut: a loop goes over a table FILE only, not a `session.x` that holds a list — upgrade: write the value's lines as a one-column CSV into the session and go over that
    if (!isSessionFileName(block.over)) return failed(T.loopNeedsFile(block.over));
    const item = itemParam(block);
    if (!item.ok) return failed(item.note);
    const constants = await constantsOf(tx, ctx, block, scope);
    if (!constants.ok) return failed(constants.note);
    if (!(await scope.file(block.over))) return failed(T.noFile(block.over)); // the guarded read: a name the block declares
    const f = await sessionFile(tx, ctx.sessionId, block.over);
    if (!f) return failed(T.noFile(block.over));
    const offer = await offerList(tx, { id: ctx.userId }, { chatId: ctx.chatId, subagentId: block.subagentId, fileId: f.id, orderText: block.label, sessionId: ctx.sessionId }, { mapColumns: codeMap(block, item.param) });
    if (!offer.ok) return failed(offer.why);
    const started = await startList(tx, { id: ctx.userId }, offer.listId, { stopOnFail: block.onFail === "stop" });
    if (!started.ok) return failed(started.why);
    const r = await step(tx, ctx, block, offer.listId, constants.values);
    if ("more" in r) return { kind: "started", runIds: r.more, note: `${T.loopRows(offer.rows)} ${r.note ?? ""}`.trim() };
    return { kind: "ended", outcome: r.outcome, ...(r.note ? { note: r.note } : {}) };
  },

  async finish(tx, ctx, block, scope, runIds) {
    const [row] = await tx.select({ listId: listRows.listId, status: listRows.status, note: listRows.note, list: listRuns.status }).from(listRows)
      .innerJoin(listRuns, and(eq(listRuns.id, listRows.listId), eq(listRuns.sessionId, ctx.sessionId)))
      .where(inArray(listRows.runId, runIds)).limit(1);
    if (!row) return { outcome: "failed", note: T.loopStopped };
    // The owner stopped a row's run (even one that never began): the list stops, as listloop does for a stopped run.
    const ended = await tx.select({ status: runs.status, owed: runs.govSubmitOwed, submitted: runs.ownerSubmitAt }).from(runs).where(inArray(runs.id, runIds));
    if (ended.some((r) => r.status === "stopped")) {
      await controlList(tx, { id: ctx.userId }, row.listId, "stop");
      return { outcome: "stopped", note: T.loopStopped };
    }
    // R4 / R12 (D-integ-review1 M1, L1): a row's government run that ended owing the owner's own Submit: the driver paused the
    // list at that row (rowRunChanged, the same path as a chat list); the block holds for the owner, whatever its onFail. No
    // next row starts. Once the Submit is recorded, the block is finished again here and the list goes on.
    if (ended.some((r) => r.status === "done" && r.owed && !r.submitted)) {
      for (const id of runIds) await rowRunChanged(tx, id, "done");
      return { hold: WORKFLOW_TERMS.submitOwed };
    }
    // D-integ-review2 (LOW-2): only the pause the driver made for THIS row's owed Submit (its note says so) is undone, and only now
    // that the Submit is answered (recorded, or "nothing to submit"); an owner's own pause is never undone here.
    if (row.status === "done" && row.list === "paused" && row.note === LIST_TERMS.rowSubmitOwed && ended.every((r) => r.status === "done")) {
      await controlList(tx, { id: ctx.userId }, row.listId, "resume");
    }
    const constants = await constantsOf(tx, ctx, block, scope);
    if (!constants.ok) {
      await controlList(tx, { id: ctx.userId }, row.listId, "stop");
      return { outcome: "failed", note: constants.note };
    }
    return step(tx, ctx, block, row.listId, constants.values);
  },
};

/** D-integ-review1 (M1): the owner stopped the workflow: the list of a loop block whose row ran `runIds` stops too (a held row's run has ended). */
export async function stopListsOfRuns(tx: Tx, userId: string, runIds: string[]): Promise<void> {
  if (!runIds.length) return;
  const rows = await tx.select({ listId: listRows.listId }).from(listRows).where(inArray(listRows.runId, runIds));
  for (const listId of new Set(rows.map((r) => r.listId))) await controlList(tx, { id: userId }, listId, "stop");
}
