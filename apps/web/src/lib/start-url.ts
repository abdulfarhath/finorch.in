/**
 * Start pages of runs (TRAINING_LOOP §2 "start_url: from the order, the guide, or the explorer's first OPEN").
 *
 * - Training: `runs.loop_state.training.startUrl` (from the teach card, from the order, or the first OPEN).
 * - Replay: the page the soldier's training run started on, so a replay opens its own tab (no "no tab" refusal).
 * - Order with a site name but no URL ("order on shopkart a pant"): the confirmed allow rule whose host name is a word
 *   of the order (code-only guess, no AI; the rule is already confirmed, so no rule step).
 * URLs only, never a value.
 */
import { and, desc, eq, inArray, isNotNull, loadVerifiedSkill, rules, runs, skills, type RunLoopState, type Tx } from "@orchesh/db";

/** The training state's start page (≤ 500 chars, as the extension `start` message allows). */
export const trainingStartUrl = (ls: RunLoopState | undefined | null): string | undefined => {
  const u = ls?.training?.startUrl;
  return typeof u === "string" && u.length <= 500 ? u : undefined;
};

/**
 * The start page of a soldier: its newest signed recipe's `start.url` (format 4, CORE2-3 RC-4: covered by the content
 * hash and the signature); a format 3 recipe has none: the newest training (or demo) run that wrote any version of it.
 */
export async function subagentStartUrl(tx: Tx, subagentId: string): Promise<string | undefined> {
  const ids = (await tx.select({ id: skills.id }).from(skills).where(eq(skills.subagentId, subagentId))).map((x) => x.id);
  if (!ids.length) return undefined;
  const [live] = await tx.select({ id: skills.id }).from(skills)
    .where(and(eq(skills.subagentId, subagentId), eq(skills.status, "approved"), isNotNull(skills.kmsSignature))).orderBy(desc(skills.version)).limit(1);
  if (live) {
    // A savepoint: a skill that fails its check here only falls back (the run itself refuses it, R8).
    const url = await tx.transaction(async (sp) => (await loadVerifiedSkill(sp, live.id)).recipe.start?.url).catch(() => undefined);
    if (url && url.length <= 500) return url;
  }
  const [tr] = await tx.select({ loopState: runs.loopState }).from(runs)
    .where(and(inArray(runs.mode, ["training", "demo"]), inArray(runs.skillId, ids))).orderBy(desc(runs.createdAt)).limit(1);
  return trainingStartUrl(tr?.loopState);
}

/** Host name without "www." and the public suffix guess: "www.shopkart.test" -> "shopkart". */
const nameLabel = (host: string) => host.replace(/^www\./, "").split(".")[0] ?? "";

/**
 * A start page for an order that names a site without a URL: a host with a confirmed `allow` rule whose name label
 * ("shopkart") is a word of the order. One site only (two different sites named: no guess). Prefers the `www.` host.
 */
export async function guessStartUrl(tx: Tx, order: string): Promise<string | undefined> {
  const words = new Set(order.toLowerCase().split(/[^a-z0-9-]+/).filter((w) => w.length >= 3));
  if (!words.size) return undefined;
  const rows = await tx.selectDistinct({ domain: rules.domain }).from(rules)
    .where(and(eq(rules.verdict, "allow"), isNotNull(rules.approvedAt), eq(rules.reviewNeeded, false)));
  const hits = rows.map((r) => r.domain.trim().toLowerCase()).filter((d) => d !== "localhost" && words.has(nameLabel(d)));
  const names = new Set(hits.map(nameLabel));
  if (names.size !== 1) return undefined;
  const host = hits.find((d) => d.startsWith("www.")) ?? hits.sort((a, b) => a.length - b.length)[0]!;
  return `https://${host}/`;
}
