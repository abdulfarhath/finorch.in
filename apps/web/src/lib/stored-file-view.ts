/** Feature #8: the list item the pages and the list route share (JSON-safe: dates are ISO strings). Metadata only. */
import type { StoredFileMeta } from "@orchesh/db";

export type StoredFileItem = {
  id: string;
  name: string;
  type: string;
  size: number;
  source: StoredFileMeta["source"];
  clientRef: string | null;
  runId: string | null;
  stepId: string | null;
  /** The file slot it was kept under (`file.x`), or null: the card picker lists a slot's own files first. */
  slot: string | null;
  at: string;
};

export const toFileItem = (f: StoredFileMeta): StoredFileItem => ({
  id: f.id, name: f.name, type: f.type, size: f.size, source: f.source, clientRef: f.clientRef, runId: f.runId, stepId: f.stepId, slot: f.slot,
  at: f.createdAt.toISOString(),
});
