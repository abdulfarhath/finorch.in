/**
 * #5 WORKFLOWS (D-wf1): the seams between the workflow engine (lib/workflows/engine.ts) and the code that does each
 * block. The engine owns order, status per block, onFail, conditions and waits; an executor does ONE block and returns
 * what happened. Executors get values by NAME through `WorkflowScope` (code reads the vault; the AI never sees a value).
 *
 * Interfaces for the lanes not in this base (lane/listloop, lane/extract, lane/downloads): `LoopExecutor`,
 * `ExtractExecutor` and `WorkflowFiles`. Here they are stubs that return outcome "failed" with a plain note; the
 * integrator wires the real ones in `executors.ts` without touching the engine.
 */
import type { Tx } from "@orchesh/db";
import type { WorkflowBlock, WorkflowOutcome } from "@orchesh/shared";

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
  | { kind: "sleep"; until: Date; note?: string };

export interface BlockExecutor<B extends WorkflowBlock = WorkflowBlock> {
  /** Starts (or does) the block. Inputs are read through `scope` by the names in `block.inputs`. */
  run(tx: Tx, ctx: WorkflowCtx, block: B, scope: WorkflowScope): Promise<BlockResult>;
  /**
   * A started block whose run(s) ended: read their statuses, copy the declared outputs into the workflow's scope by
   * name, and say the outcome. Only for executors that return "started".
   */
  finish?(tx: Tx, ctx: WorkflowCtx, block: B, scope: WorkflowScope, runIds: string[]): Promise<{ outcome: WorkflowOutcome; note?: string }>;
}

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
