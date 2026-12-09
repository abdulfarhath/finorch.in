/**
 * #5 WORKFLOWS (D-wf1): the seams between the workflow engine (lib/workflows/engine.ts) and the code that does each
 * block. The engine owns order, status per block, onFail, conditions and waits; an executor does ONE block and returns
 * what happened. Executors get values by NAME through `WorkflowScope` (code reads the vault; the AI never sees a value).
 *
 * The loop block runs on lane/listloop's driver (loop.ts) and the extract block on the sheet readers (extract.ts); both are
 * the defaults in `executors.ts` (D-integ-wf).
 */
import type { Tx } from "@orchesh/db";
import type {
  WorkflowBlock, WorkflowBlockState, WorkflowDefinition, WorkflowOutcome, WorkflowRunStatus, WorkflowSave, WorkflowTrigger,
} from "@orchesh/shared";

/** Who and where: one workflow run. */
export interface WorkflowCtx {
  userId: string;
  workflowId: string;
  workflowRunId: string;
  /** The work session whose vault holds the run's values. */
  sessionId: string;
  chatId: string | null;
  /** D-free: the owner's free mode (email / HTTP to a KNOWN target send without asking). */
  free: boolean;
}

/** Values by NAME (`session.x`, `file.x`). Real values stay in code. */
export interface WorkflowScope {
  /** A value's text, or null when the run has none by that name. */
  get(name: string): Promise<string | null>;
  /** Saves a value under `name` (an executor's output). */
  put(name: string, label: string, value: string): Promise<void>;
  /** A file's name, type and bytes, or null. */
  file(name: string): Promise<{ fileName: string; mime: string; bytes: Uint8Array } | null>;
  /** Saves a file under `name` (`file.x`, an executor's output: an extract table, a skill run's download). */
  putFile?(name: string, fileName: string, mime: string, bytes: Uint8Array): Promise<void>;
}

/** What one block did. */
export type BlockResult =
  /** Finished now. `outputs` = the names it made (must be the block's declared outputs). */
  | { kind: "ended"; outcome: WorkflowOutcome; note?: string }
  /** Started skill run(s); the engine resumes the block when they end (runs.onRunStatus). */
  | { kind: "started"; runIds: string[]; note?: string }
  /** Needs the owner's answer first (a new recipient / URL, #14). The engine marks the block waiting_owner. */
  | { kind: "ask_owner"; askId: string; note: string }
  /** A wait: resume at `until`. */
  | { kind: "sleep"; until: Date; note?: string }
  /**
   * M2 (outbox): everything is checked and the values are filled; the real send is `perform`. The engine commits the block as
   * `running` + send "intent", and runs `perform` AFTER that commit in its own transaction, at most once per run + block.
   * `perform` holds real values in memory only (never stored).
   */
  | { kind: "send"; perform: (tx: Tx) => Promise<{ ok: true; note?: string } | { ok: false; note: string }>; note: string };

/** What the engine tells an executor about how it is called. */
export interface RunOpts {
  /** true (the engine): a send is returned as `{ kind: "send" }` instead of being made inside the engine's transaction. */
  deferSend?: boolean;
}

export interface BlockExecutor<B extends WorkflowBlock = WorkflowBlock> {
  /** Starts (or does) the block. Inputs are read through `scope` by the names in `block.inputs`. */
  run(tx: Tx, ctx: WorkflowCtx, block: B, scope: WorkflowScope, opts?: RunOpts): Promise<BlockResult>;
  /**
   * A started block whose run(s) ended: read their statuses, copy the declared outputs into the workflow's scope by
   * name, and say the outcome. Only for executors that return "started".
   */
  finish?(tx: Tx, ctx: WorkflowCtx, block: B, scope: WorkflowScope, runIds: string[]): Promise<FinishResult>;
}

/**
 * What `finish` says: the block's outcome, or (a loop block, D-integ-wf) the NEXT skill run it started: the engine keeps the
 * block running and waits for that run (its id replaces the ended ones on the block).
 */
export type FinishResult =
  | { outcome: WorkflowOutcome; note?: string }
  | { more: string[]; note?: string }
  /**
   * D-integ-review1 (M1): the block's run(s) ended but the owner still owes a government Submit (R4, R12). The block and the
   * run wait for the owner (`waiting_owner`) whatever the block's onFail: no later block runs. The block keeps its run ids,
   * so it is finished again when the owner's Submit is recorded (resumeFromRun); the owner may stop the workflow.
   */
  | { hold: string };

type Of<K extends WorkflowBlock["kind"]> = Extract<WorkflowBlock, { kind: K }>;

/** One executor per block kind. condition and wait are done by the engine itself (no executor). */
export interface Executors {
  skill: BlockExecutor<Of<"skill">>;
  loop: BlockExecutor<Of<"loop">>;
  extract: BlockExecutor<Of<"extract">>;
  email: BlockExecutor<Of<"email">>;
  http: BlockExecutor<Of<"http">>;
}

// ── #14 senders (fakes in tests: no real mail, no real HTTP) ──────────────────────────────────────────────────

export interface OutgoingMail {
  to: string[];
  subject: string;
  text: string;
  attachments: { fileName: string; mime: string; bytes: Uint8Array }[];
}

/** The user's connected mail (Gmail / Outlook connector), or SMTP settings. */
export interface MailSender {
  /** A plain name for the card ("Gmail", "Outlook"). null = no mail connected. */
  name(tx: Tx, userId: string): Promise<string | null>;
  send(tx: Tx, userId: string, mail: OutgoingMail): Promise<{ ok: true } | { ok: false; note: string }>;
}

/** Makes one HTTP request to an address that the SSRF guard already pinned (lib/workflows/ssrf.ts). */
export interface HttpTransport {
  request(o: { url: URL; ip: string; method: "POST" | "PUT"; json: string; timeoutMs: number }): Promise<{ status: number }>;
}

// ── The store the editor, the run page, the API and the chat use (lib/workflows/store.ts implements it) ──────────

export interface WorkflowListItem {
  id: string;
  name: string;
  schedule: string | null;
  nextDueAt: Date | null;
  version: number | null;
  blocks: number;
  lastRun: { id: string; status: WorkflowRunStatus; createdAt: Date } | null;
}

export interface WorkflowDetail {
  id: string;
  name: string;
  schedule: string | null;
  nextDueAt: Date | null;
  version: number;
  definition: WorkflowDefinition;
  versions: { version: number; createdAt: Date; status: "draft" | "approved" | "retired" }[];
}

export interface WorkflowRunView {
  id: string;
  workflowId: string;
  workflowName: string;
  version: number;
  trigger: WorkflowTrigger;
  status: WorkflowRunStatus;
  createdAt: Date;
  endedAt: Date | null;
  /** In block order: the saved block's label and kind with its state. */
  blocks: (WorkflowBlockState & { label: string; kind: WorkflowBlock["kind"]; onFail: "stop" | "continue" })[];
}

/** All under withUser (RLS): another user's workflow is simply not found (null / WorkflowNotFound). */
export interface WorkflowStore {
  list(tx: Tx): Promise<WorkflowListItem[]>;
  get(tx: Tx, workflowId: string): Promise<WorkflowDetail | null>;
  /** Creates the workflow and its signed version 1 (the Save press is the owner's approval, R8). */
  create(tx: Tx, userId: string, save: WorkflowSave): Promise<{ workflowId: string; version: number }>;
  /** A new signed version; name and schedule updated (next_due_at recomputed from the cron in Asia/Kolkata). */
  update(tx: Tx, userId: string, workflowId: string, save: WorkflowSave): Promise<{ version: number }>;
  archive(tx: Tx, userId: string, workflowId: string): Promise<void>;
  /** Starts a run of the live version (verified first, R8). */
  start(tx: Tx, userId: string, workflowId: string, o: { trigger: WorkflowTrigger; chatId?: string | null; values?: Record<string, string> }): Promise<{ workflowRunId: string }>;
  stop(tx: Tx, userId: string, workflowRunId: string): Promise<void>;
  run(tx: Tx, workflowRunId: string): Promise<WorkflowRunView | null>;
  runs(tx: Tx, workflowId: string, limit?: number): Promise<WorkflowRunView[]>;
}
