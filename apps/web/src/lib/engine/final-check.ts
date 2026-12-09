/**
 * Lane rules (#10) + lane/quality (Q2): the final check of a replay, after the owner's code check rules passed.
 * Called by loop.ts `endCheck` only when every code check rule (check-rules.ts) passed. With quality mode ON it asks the
 * model (quality.ts `checkEffect`: the value-blind page table and, when one passes lib/ai/shot.ts, a masked screenshot;
 * R2/R3) whether the page shows the whole task's result. Its answer never approves a gate and never holds a value.
 *
 *  - quality OFF (QUALITY_FIRST=0): ok, no model call (today's path, exactly).
 *  - "yes": ok.
 *  - "no": not ok; `missing` = the model's one short reason (no values; the prompt forbids them and the reason is capped).
 *  - "unsure" (the page cannot tell, or the model could not answer: no key, cap, outage): ok. A replay has no retry
 *    ladder at the end (training does: there "unsure" refuses DONE); the code check rules already passed, so a
 *    model that cannot tell never turns a replay that did every saved step into a failure. Decided by the cloud
 *    integrator, 9 Dec 2026 (D-integ-final).
 */
import type { Tx } from "@orchesh/db";
import type { Snapshot } from "@orchesh/snapshot";
import { qualityFirst } from "../policy";
import { checkEffect, type Effect } from "./quality";

export interface FinalCheckCtx {
  runId: string;
  userId: string;
  sessionId?: string | null;
  /** Names of the page's kept labels the code rules were checked against (no values). */
  pageLabels: readonly string[];
  /** What the run was for (the skill's name or the order, owner's words; never a value). */
  goal?: string;
  /** The page at the end and, when the extension sent one, its unchecked screenshot frame (checkEffect verifies it). */
  snap?: Snapshot;
  shot?: unknown;
  epoch?: number;
  /** The step words done so far (intents, no values). */
  done?: readonly string[];
  /** Runs `fn` in the run's own transaction (RLS: the user's rows). Without it there is no model call. */
  db?: <T>(fn: (t: Tx) => Promise<T>) => Promise<T>;
  /** Tests: the effect check (default quality.ts checkEffect). */
  check?: typeof checkEffect;
}

export type FinalCheckResult = { ok: true } | { ok: false; missing: string[] };

export async function finalCheck(ctx: FinalCheckCtx): Promise<FinalCheckResult> {
  if (!qualityFirst() || !ctx.snap || !ctx.db) return { ok: true };
  const check = ctx.check ?? checkEffect;
  const snap = ctx.snap;
  const v: Effect = await ctx.db((t) => check(t, { userId: ctx.userId, runId: ctx.runId, sessionId: ctx.sessionId ?? null }, {
    intent: `The whole task is finished: ${(ctx.goal ?? "").slice(0, 300)}`, snap, done: ctx.done ?? [],
    ...(ctx.shot !== undefined ? { shot: ctx.shot } : {}), ...(ctx.epoch !== undefined ? { epoch: ctx.epoch } : {}),
  }));
  if (v.happened !== "no") return { ok: true };
  const why = v.reason.replace(/\s+/g, " ").trim().slice(0, 160);
  return { ok: false, missing: [why ? `the final check does not see the result (${why})` : "the final check does not see the result"] };
}
