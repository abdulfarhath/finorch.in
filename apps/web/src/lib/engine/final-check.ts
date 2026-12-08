/**
 * HOOK: lane/quality's Opus final check plugs in here, after the code rules pass.
 * Called by loop.ts only when every code check rule (check-rules.ts) passed. It returns ok today. When lane/quality is
 * merged, this function asks the model (with masked screenshots only, R2/R3) whether the run reached its goal and
 * lists what is missing in plain words (no values).
 */
export interface FinalCheckCtx {
  runId: string;
  userId: string;
  /** Names of the page's kept labels the code rules were checked against (no values). */
  pageLabels: readonly string[];
}

export type FinalCheckResult = { ok: true } | { ok: false; missing: string[] };

// shortcut: the Opus final check is a hook that returns ok — upgrade: plug in lane/quality's check after it merges (SHORTCUTS 323)
export async function finalCheck(_ctx: FinalCheckCtx): Promise<FinalCheckResult> {
  return { ok: true };
}
