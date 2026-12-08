/**
 * D-158 (P5b): files the site downloaded during a run, kept as evidence of kind `download` for the run's current step
 * (CONTRACT.md §2, §10). The extension uploads the bytes (only when the user turned the setting on); this module
 * checks them and makes the evidence row; the AI gets one line with the file name (digit parts masked) and type.
 * Not masked: a downloaded receipt holds the user's own values, like the portal's file would; it is stored in the
 * BlobStore under the user's prefix (RLS on the row, R9) and never read by the AI (R2/R3).
 */
import { randomUUID, createHash } from "node:crypto";
import { isTerminal, type NewStoredFile, type TrainingLoopState } from "@orchesh/db";
import {
  DOWNLOADS_PER_RUN, DOWNLOAD_TYPES, bytesMatchType, cleanFileName, downloadAiLine, downloadSkipAiLine, zRunStatus,
  type DownloadHeaders, type DownloadSkip, type RunMode, type RunStatus,
} from "@orchesh/shared";
import { fileSlotFromLabel, type ValueCheck } from "./file-slot-name";
import { stepIdOf } from "./engine/step-saver";

/** Bytes of the name kept in the blob key (base64url fits the BlobStore key alphabet; the key stays under 512). */
const NAME_KEY_BYTES = 240;

/** Blob key: u/<userId>/r/<runId>/d/<uuid>/<base64url(name)>.<ext>. The file name lives in the key (no new column). */
export function downloadBlobKey(userId: string, runId: string, name: string, type: DownloadHeaders["type"]): string {
  const b = Buffer.from(name, "utf8").subarray(0, NAME_KEY_BYTES);
  return `u/${userId}/r/${runId}/d/${randomUUID()}/${b.toString("base64url")}.${DOWNLOAD_TYPES[type].ext[0]}`;
}

/** The file name a download's blob key holds, or null for any other key (screenshot, receipt). */
export function downloadNameOf(s3Key: string): string | null {
  const m = /\/d\/[0-9a-f-]{36}\/([A-Za-z0-9_-]+)\.[a-z]{2,5}$/.exec(s3Key);
  if (!m) return null;
  const name = cleanFileName(Buffer.from(m[1]!, "base64url").toString("utf8").replace(/�/g, ""));
  return name || null;
}

/** The raw `x-file-name` header (percent-encoded) as a name, or null when it does not decode. */
export function headerName(raw: string | null): string | null {
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/** Lines about kept files the explorer sees, newest last. */
export const FILE_NOTES_KEEP = 3;
export function addFileNote(files: string[] | undefined, line: string): string[] {
  return [...(files ?? []).filter((f) => f !== line), line].slice(-FILE_NOTES_KEEP);
}
/** The explorer's note for the files kept so far (names and types only), or undefined. */
export const filesNote = (files: string[] | undefined): string | undefined =>
  files?.length ? `Files the site downloaded in this run (content never shown to you):\n${files.join("\n")}` : undefined;

/** Late window, as the screenshot upload: the receipt file can land just after the run is marked done. */
export const DONE_GRACE_MS = 120_000;

/** What saveDownload needs from the database and the store (the route binds them to one tx; tests fake them). */
export interface DownloadDeps {
  /** The run, read under its row lock (serialises the count). null = not this user's run. */
  run(): Promise<{ status: RunStatus; endedAt: Date | null; mode: RunMode } | null>;
  countDownloads(): Promise<number>;
  put(key: string, body: Buffer, mime: string): Promise<void>;
  remove(key: string): Promise<void>;
  insert(row: { stepId: string | null; kind: "download"; s3Key: string; sha256: string; masked: false }): Promise<string>;
  audit(evidenceId: string): Promise<void>;
  /** Feature #8: the file slot of this step (`file.<snake>`) or null: replay = the recipe step's `saves_file`, training = from its target label. */
  slotFor(stepId: string | null): Promise<string | null>;
  /** Feature #8: the stored_files row for the same blob (same transaction as the evidence row). */
  insertFile(row: Omit<NewStoredFile, "userId" | "runId" | "source" | "clientRef">): Promise<void>;
  /** Training runs only: one line for the explorer (tr.files). */
  noteForAi(line: string): Promise<void>;
}

export type SaveResult = { status: 201; id: string } | { status: 404 | 409 | 410 | 415 };

/** Run still takes evidence? Not finished, or done less than DONE_GRACE_MS ago. */
export function runTakesEvidence(run: { status: RunStatus; endedAt: Date | null }, now = Date.now()): boolean {
  const terminal = isTerminal(run.status);
  const late = run.status === zRunStatus.enum.done && !!run.endedAt && now - run.endedAt.getTime() < DONE_GRACE_MS;
  return !terminal || late;
}

/**
 * Check and store one downloaded file. 404 no run, 410 run finished, 409 the run already holds DOWNLOADS_PER_RUN
 * files, 415 the bytes are not the named type. 201 = blob written, row made, audit row, AI line (training).
 */
export async function saveDownload(
  deps: DownloadDeps,
  input: { userId: string; runId: string; h: DownloadHeaders; body: Buffer; now?: number },
): Promise<SaveResult> {
  const { userId, runId, h, body } = input;
  if (!bytesMatchType(body, h.type)) return { status: 415 };
  const run = await deps.run();
  if (!run) return { status: 404 };
  if (!runTakesEvidence(run, input.now)) return { status: 410 };
  if ((await deps.countDownloads()) >= DOWNLOADS_PER_RUN) return { status: 409 };
  const s3Key = downloadBlobKey(userId, runId, h.name, h.type);
  // Blob first; a failed commit leaves an orphan blob that the retention job sweeps (A-58), as the screenshot route.
  await deps.put(s3Key, body, DOWNLOAD_TYPES[h.type].mime);
  try {
    const sha256 = createHash("sha256").update(body).digest("hex");
    const id = await deps.insert({ stepId: h.stepId, kind: "download", s3Key, sha256, masked: false });
    await deps.audit(id);
    const slot = await deps.slotFor(h.stepId);
    await deps.insertFile({
      stepId: h.stepId, slot, name: h.name, size: body.length, mime: DOWNLOAD_TYPES[h.type].mime, type: h.type, sha256, s3Key, evidenceId: id,
    });
    if (run.mode === "training") await deps.noteForAi(downloadAiLine(h.name, h.type, h.stepId, slot));
    return { status: 201, id };
  } catch (e) {
    await deps.remove(s3Key).catch(() => {});
    throw e;
  }
}

/**
 * Training run: the slot a step's download is stored under, from the step's target label (code, no word list). The label
 * may hold a value of the run, so the slot is built only from its value-free words (fileSlotFromLabel, H1); nothing
 * safe left = `file.download_<n>`, n = the step's number. The step is a saved one, or the act still in flight (its
 * control is `seen.target`). null = unknown step. `check` = the user-wide value check (anyValueCheck, fix3 H-A).
 *
 * fix3 M-B: the extension's x-step-id is the id the step WILL get (`stepIdOf(tr.nextNo)`, sent with the act), not the
 * in-flight act's own id (`a<n>`). A download that lands before the step is saved therefore matches `stepIdOf(nextNo)`.
 */
export function trainingSlot(
  tr: Pick<TrainingLoopState, "steps" | "inFlight" | "seen" | "nextNo">, stepId: string | null, check: ValueCheck = () => false,
): string | null {
  if (!stepId) return null;
  const at = tr.steps.findIndex((x) => x.id === stepId);
  const saved = at >= 0 ? tr.steps[at] : undefined;
  if (!saved && !(tr.inFlight && stepId === stepIdOf(tr.nextNo))) return null;
  const label = saved ? saved.target?.label.find((l) => !l.startsWith("#")) : tr.seen?.target?.label;
  const no = Number(/(\d+)$/.exec(stepId)?.[1]) || (at >= 0 ? at + 1 : tr.steps.length + 1);
  return fileSlotFromLabel(label, check, no);
}

/** The explorer line for a skipped download (from `/evidence/missing` with kind `download`). */
export const skipNote = (reason: DownloadSkip, stepId: string | null | undefined) => downloadSkipAiLine(reason, stepId);

/**
 * One evidence row as the evidence page shows it. A download shows its file name and opens through the files route
 * (right type, inline only for PDF / PNG / JPEG, sandboxed); screenshots and receipts open the PNG route as before.
 */
export function evidenceRowView(e: { id: string; kind: string; s3Key: string }, kindLabel: Record<string, string>) {
  const label = kindLabel[e.kind] ?? e.kind;
  if (e.kind !== "download") return { label, name: null, href: `/api/evidence/${e.id}` };
  return { label, name: downloadNameOf(e.s3Key) ?? label, href: `/api/files/evidence/${e.id}` };
}
