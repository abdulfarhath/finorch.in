/**
 * History page of one subagent (loop 9.9, brief 2.8): its runs, files and usage. Call inside `withRequestUser`
 * (RLS keeps other users out); every read here also filters on the subagent. Steps come from `liveFiles`.
 * Names, kinds, counts and tokens only: no value (R2, R3).
 */
import type { Tx } from "@orchesh/db";
import { loadFiles } from "./files-list";
import { loadRuns } from "./runs-list";
import { subagentUsage } from "./usage";

/** Newest runs shown on the History page; all runs are on /runs. */
export const HISTORY_RUNS = 20;

export async function loadSubagentHistory(tx: Tx, subagentId: string) {
  const runs = await loadRuns(tx, "all", { subagentId, limit: HISTORY_RUNS });
  const files = await loadFiles(tx, "all", { subagentId });
  const usage = await subagentUsage(tx, subagentId);
  return { runs, files, usage };
}
