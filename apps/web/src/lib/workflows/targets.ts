/**
 * #14 (D-wf1) ask once: which recipients / URLs of a workflow the owner already answered.
 *
 * The hash of a target (workflow_targets.target_hash) is HMAC-SHA256 keyed with HKDF(server secret, info = user id),
 * over `kind:normalized target`. Why not sha256(userId + target): the user id is not secret, so anyone with a copy of the
 * table could confirm a guessed address offline; with the server secret they cannot, and the key differs per user so the
 * same address has a different hash for each user. Why not the vault's KeyProvider.sign: KMS signing is ECDSA (a new
 * answer each time), a hash must be the same every time. The secret is BETTER_AUTH_SECRET (the app always has it), else
 * LOCAL_MASTER_KEY. Rotating it makes every old answer unknown, so the owner is asked again (safe direction).
 *
 * The gate (`gateTargets`) decides, for one send block, whether the code may send now:
 *   free ON : every target known "allow" -> go; an unknown target -> ask the owner once (a card), a "deny" -> fail.
 *   free OFF: D-cc2 (Send asks): ask every time, except a target the owner just answered Yes for in THIS run + block.
 * The Yes (owner-ask.ts) stores "allow" per (workflow, target); No stores "deny" (a denied target fails, never asked again).
 *
 * MED-1 (free mode ON): one card per (workflow, target set), however many runs wait. A run that needs targets another run of
 * the SAME workflow already has a pending card for, links to that card (`via_ask_id`, no card of its own); the one answer
 * resumes every linked run (owner-ask.ts). A scheduled start is NOT skipped while an earlier run waits: it starts, reaches
 * the same block, links, and waits; so a missed day is not lost and the owner still sees one card. (Free mode OFF asks every
 * send, per run, as D-cc2 says.)
 */
import { createHmac, hkdfSync } from "node:crypto";
import { and, asc, eq, inArray, isNull, ne, sql, uuidv7, workflowAsks, workflowTargets, workflows, type Tx } from "@orchesh/db";
import type { BlockResult, WorkflowCtx } from "./types";
import { postOwnerAsk, type AskDeps } from "./owner-ask";

export type TargetKind = "email" | "http";

/** A recipient as it is compared: trimmed, lower case. */
export const normalizeAddress = (a: string): string => a.trim().toLowerCase();

/** A URL as it is compared: origin + path + query (the transport sends the query, so it is part of the target; no fragment), host lower case, no trailing slash on the path. */
export function normalizeUrl(u: URL): string {
  return `${u.protocol}//${u.host.toLowerCase()}${u.pathname.replace(/\/+$/, "")}${u.search}`;
}

function secret(env: Record<string, string | undefined>): string {
  const s = env.BETTER_AUTH_SECRET || env.LOCAL_MASTER_KEY;
  if (!s) throw new Error("no server secret for target hashes");
  return s;
}

export function targetHash(userId: string, kind: TargetKind, normalized: string, env: Record<string, string | undefined> = process.env): string {
  const key = Buffer.from(hkdfSync("sha256", secret(env), "workflow-targets-v1", userId, 32));
  return createHmac("sha256", key).update(`${kind}:${normalized}`).digest("hex");
}

/** One thing a send block goes to: `show` is for the OWNER's card only (never the brain, never a log). */
export interface Target { hash: string; show: string }

export type Gate =
  | { kind: "go" }
  | { kind: "stop"; note: string }
  | { kind: "ask"; result: Extract<BlockResult, { kind: "ask_owner" }> };

export interface GateDeps extends AskDeps {
  /** Tests: the verdicts without a database. */
  verdicts?: (tx: Tx, workflowId: string, kind: TargetKind, hashes: string[]) => Promise<Map<string, "allow" | "deny">>;
}

export async function storedVerdicts(tx: Tx, workflowId: string, kind: TargetKind, hashes: string[]): Promise<Map<string, "allow" | "deny">> {
  if (!hashes.length) return new Map();
  const rows = await tx.select({ h: workflowTargets.targetHash, v: workflowTargets.verdict }).from(workflowTargets)
    .where(and(eq(workflowTargets.workflowId, workflowId), eq(workflowTargets.kind, kind), inArray(workflowTargets.targetHash, hashes)));
  return new Map(rows.map((r) => [r.h, r.v]));
}

/**
 * "Forget answers" (L2): removes what the owner answered for a workflow, so the next send asks again. `verdict` limits it to
 * the denials (what a changed recipient / URL clears); `kinds` limits it to email or http. Returns how many were removed.
 */
export async function forgetAnswers(tx: Tx, userId: string, workflowId: string, o: { verdict?: "allow" | "deny"; kinds?: readonly TargetKind[] } = {}): Promise<number> {
  const conds = [eq(workflowTargets.userId, userId), eq(workflowTargets.workflowId, workflowId)];
  if (o.verdict) conds.push(eq(workflowTargets.verdict, o.verdict));
  if (o.kinds?.length) conds.push(inArray(workflowTargets.kind, [...o.kinds]));
  return (await tx.delete(workflowTargets).where(and(...conds)).returning({ id: workflowTargets.id })).length;
}

/**
 * Decides one send. `block` = the block's id and label (owner words). An answered Yes of this run + block covers
 * its targets (that is how the engine's resume goes through, also with free mode OFF).
 */
export async function gateTargets(
  tx: Tx, ctx: WorkflowCtx, block: { id: string; label: string }, kind: TargetKind, targets: readonly Target[], deps: GateDeps = {},
): Promise<Gate> {
  // RLS: another user's workflow is not visible, so it is not theirs to send from.
  const [wf] = await tx.select({ id: workflows.id, archived: workflows.archived }).from(workflows).where(eq(workflows.id, ctx.workflowId));
  if (!wf) return { kind: "stop", note: "This workflow was not found." };
  if (wf.archived) return { kind: "stop", note: "This workflow was removed, so nothing was sent." }; // LOW-6
  const hashes = targets.map((t) => t.hash);
  const known = await (deps.verdicts ?? storedVerdicts)(tx, ctx.workflowId, kind, hashes);
  if (hashes.some((h) => known.get(h) === "deny")) {
    return { kind: "stop", note: kind === "email" ? "You said not to send to one of these addresses." : "You said not to call this address." };
  }
  const [mine] = await tx.select().from(workflowAsks)
    .where(and(eq(workflowAsks.workflowRunId, ctx.workflowRunId), eq(workflowAsks.blockId, block.id)));
  if (mine?.status === "no") return { kind: "stop", note: "You said no." };
  const answeredYes = new Set(mine?.status === "yes" ? mine.targetHashes : []);
  const need = targets.filter((t) => !answeredYes.has(t.hash) && (!ctx.free || known.get(t.hash) !== "allow"));
  if (!need.length) return { kind: "go" };
  // A pending row that waits on ANOTHER run's card (via) is a live wait only while that card is still pending; otherwise the
  // link is stranded (the card was answered or closed in a concurrent transaction) and it is decided again below (D-wf10).
  if (mine?.status === "pending" && mine.viaAskId) {
    const [live] = await tx.select({ id: workflowAsks.id }).from(workflowAsks)
      .where(and(eq(workflowAsks.id, mine.viaAskId), eq(workflowAsks.status, "pending"))).for("update");
    if (live) return { kind: "ask", result: { kind: "ask_owner", askId: live.id, note: "Waiting for your answer to the question already asked." } };
  } else if (mine?.status === "pending") {
    return { kind: "ask", result: { kind: "ask_owner", askId: mine.id, note: "Waiting for your answer." } };
  }
  if (ctx.free) {
    // MED-1: another run of this workflow already asked about these targets: wait on its card, post no new one.
    // D-wf10 (a): the card row is locked FOR UPDATE and the "its run still waits" check is part of the same statement, so the
    // answer / close of that card (which updates the row) cannot slip in between the read and the link (READ COMMITTED
    // re-checks status = 'pending' on the locked row after waiting).
    const covered = sql`${workflowAsks.targetHashes} @> array[${sql.join(need.map((t) => sql`${t.hash}`), sql`, `)}]::text[]`;
    const [via] = await tx.select({ id: workflowAsks.id }).from(workflowAsks).where(and(
      eq(workflowAsks.userId, ctx.userId), eq(workflowAsks.workflowId, ctx.workflowId), eq(workflowAsks.kind, kind), eq(workflowAsks.status, "pending"),
      isNull(workflowAsks.viaAskId), ne(workflowAsks.workflowRunId, ctx.workflowRunId), covered,
      // Only a card whose run still waits (a stopped / ended run's card is closed and never reused).
      sql`exists (select 1 from workflow_runs r where r.id = ${workflowAsks.workflowRunId} and r.status = 'waiting_owner')`,
    )).orderBy(asc(workflowAsks.createdAt)).limit(1).for("update", { of: workflowAsks });
    if (via) {
      const needed = need.map((t) => t.hash);
      // A new row (new id): an old card of this run + block can never answer the new link (D-wf10 (b)).
      await tx.delete(workflowAsks).where(and(eq(workflowAsks.workflowRunId, ctx.workflowRunId), eq(workflowAsks.blockId, block.id)));
      await tx.insert(workflowAsks).values({
        id: uuidv7(), userId: ctx.userId, workflowId: ctx.workflowId, workflowRunId: ctx.workflowRunId, blockId: block.id, kind, targetHashes: needed, viaAskId: via.id,
      });
      return { kind: "ask", result: { kind: "ask_owner", askId: via.id, note: "Waiting for your answer to the question already asked." } };
    }
  }
  // Free mode OFF: ask for ALL targets of the block at once, so one Yes of this run + block covers them (an earlier Yes of the
  // row, e.g. given before free mode was switched off, is replaced by the full set: no ask that loops on the rest).
  const ask = await postOwnerAsk(tx, ctx, { blockId: block.id, label: block.label, kind, targets: ctx.free ? need : targets, fresh: ctx.free }, deps);
  return { kind: "ask", result: ask };
}
