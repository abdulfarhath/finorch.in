/**
 * Teach, server side (B6.2, docs/05): bind hashes for the extension's local bind match, trace storage,
 * the recipe writer call, and the draft (checker + dry run + placement). Values are decrypted only to be hashed
 * with a per-request salt and dropped; they never reach the AI, a log or the draft (R2, R3, R10).
 */
import { randomBytes } from "node:crypto";
import { AiError, call } from "@orchesh/ai-proxy";
import {
  type TeachDraft, type TeachPlacement, type TeachStatus, type Tx,
  agents, and, clientFields, eq, inArray, loadVerifiedSkill, piiVault, skills, subagents, teachSessions, withUser,
} from "@orchesh/db";
import { type Binds, type Recipe, zAiPurpose, zBinds, zRecipe, zTrace, type Trace } from "@orchesh/shared";
import { textHash } from "@orchesh/snapshot";
import { blobStoreFromEnv, decryptField, keyProviderFromEnv } from "@orchesh/vault";
import { auditAs } from "./audit";
import { appDb } from "./db";
import { alignSteps, checkRecipe, dryRun, fieldmapVar, keywordTokens, KNOWN_BINDS, recipeTexts, traceVar } from "./teach-check";

export class TeachError extends Error {}

export const traceBlobKey = (userId: string, sessionId: string) => `u/${userId}/teach/${sessionId}/trace.json`;

/** Same as `bindHash` in apps/extension/src/page/recorder.ts (CONTRACT.md "Bind hash"). */
const bindHash = (salt: string, v: string) => textHash(salt + v.toLowerCase().replace(/\s+/g, " ").trim());

/**
 * `{ salt, binds }` for the session's client: one fresh random salt, one hash per stored profile field.
 * Each value is decrypted (aad = vault token), hashed and dropped.
 */
export async function teachBinds(tx: Tx, clientId: string): Promise<{ salt: string; binds: Binds }> {
  const salt = randomBytes(16).toString("hex");
  const rows = await tx.select({
    field: clientFields.field, plain: clientFields.plainValue, token: clientFields.vaultToken,
    ciphertext: piiVault.ciphertext, dataKeyId: piiVault.dataKeyId,
  }).from(clientFields)
    .leftJoin(piiVault, eq(piiVault.token, clientFields.vaultToken))
    .where(eq(clientFields.clientId, clientId));
  const kp = keyProviderFromEnv();
  const binds: Binds = [];
  for (const r of rows) {
    if (!KNOWN_BINDS.has(r.field)) continue;
    let v = r.plain;
    if (r.token) {
      if (!r.ciphertext || !r.dataKeyId) continue;
      v = await decryptField(kp, { ciphertext: r.ciphertext, dataKeyId: r.dataKeyId }, r.token).catch(() => null);
    }
    if (v?.trim()) binds.push({ bind: r.field, hash: bindHash(salt, v) });
  }
  return { salt, binds: zBinds.parse(binds.slice(0, 1000)) };
}

// ── Draft ──────────────────────────────────────────────────────────────────

const AI_MESSAGE: Record<AiError["code"], string> = {
  no_key: "Add your Anthropic API key in Settings, then write the recipe again.",
  cap_month: "Your monthly AI token limit is reached.",
  cap_run: "The token cap was reached.",
  cap_turns: "The AI turn cap was reached.",
  pii_blocked: "The trace looked like it held personal data, so it was not sent to the AI.",
  invalid_output: "The recipe writer returned an invalid recipe twice. Write it again or record again.",
  api: "The AI request failed. Try again.",
  api_rejected: "The AI service rejected the recipe request. Try again later.",
};

/** A `drafting` row older than this is taken as a crashed call and may be retried. */
const DRAFTING_STALE_MS = 5 * 60_000;
const DRAFTABLE: readonly TeachStatus[] = ["uploaded", "failed", "blocked"];

const setStatus = (tx: Tx, id: string, status: TeachStatus, draft?: TeachDraft) =>
  tx.update(teachSessions).set({ status, ...(draft ? { draft } : {}) }).where(eq(teachSessions.id, id));

/**
 * Recipe writer → checker → dry run → placement, for one uploaded trace. One AI call (docs/05 §1).
 * ai_usage rows commit even when the call fails: AiError is caught inside the tx (R14, A-20).
 */
export async function writeDraft(userId: string, sessionId: string): Promise<TeachStatus> {
  const db = appDb();
  const s = await withUser(db, userId, async (tx) => {
    const [row] = await tx.select().from(teachSessions).where(eq(teachSessions.id, sessionId)).for("update");
    if (!row) throw new TeachError("Teach session not found.");
    const stale = row.status === "drafting" && Date.now() - row.updatedAt.getTime() > DRAFTING_STALE_MS;
    if (!DRAFTABLE.includes(row.status as TeachStatus) && !stale) {
      throw new TeachError(row.status === "drafting" ? "The recipe is being written." : "This session has no trace to write a recipe from.");
    }
    if (!row.traceKey) throw new TeachError("This session has no trace yet.");
    await setStatus(tx, sessionId, "drafting");
    return row;
  });

  try {
    let trace: Trace;
    try {
      trace = zTrace.parse(JSON.parse((await blobStoreFromEnv().get(s.traceKey!)).toString("utf8")));
    } catch {
      await withUser(db, userId, (tx) => setStatus(tx, sessionId, "failed", { problems: [], warnings: [], dryRun: [], error: "The stored trace could not be read. Record again." }));
      return "failed";
    }
    return await withUser(db, userId, async (tx) => {
      let recipe: Recipe;
      try {
        ({ output: recipe } = await call(
          { purpose: zAiPurpose.enum.recipe_write, prompt: "recipe-writer", vars: { fieldmap: fieldmapVar(), trace: traceVar(trace) }, schema: zRecipe },
          { tx, userId },
        ));
      } catch (e) {
        if (!(e instanceof AiError)) throw e;
        await setStatus(tx, sessionId, "failed", { problems: [], warnings: [], dryRun: [], error: AI_MESSAGE[e.code] });
        await auditAs(tx, { userId, actor: "user" }, "teach.draft", sessionId, `failed:${e.code}`);
        return "failed" as const;
      }
      // shortcut: checker failures are not sent back to the writer for one more try (only schema failures are, in ai-proxy) — upgrade: one re-ask with the problem list in a `{{checker}}` prompt slot (needs a prompt change + eval run)
      const aligned = alignSteps(recipe.steps, trace.events);
      const check = checkRecipe(recipe, trace, aligned);
      const status: TeachStatus = check.ok ? "ready" : "blocked";
      const draft: TeachDraft = check.ok
        ? {
          files: { recipe, fieldmap: check.fieldmap, gates: check.gates },
          problems: [], warnings: check.warnings, dryRun: dryRun(recipe, trace, aligned),
          placement: await suggestPlacement(tx, recipe),
        }
        // Blocked: the draft is not shown (docs/12 B6), only what the checker found.
        : { problems: check.problems, warnings: check.warnings, dryRun: [] };
      await setStatus(tx, sessionId, status, draft);
      await auditAs(tx, { userId, actor: "user" }, "teach.draft", sessionId, status);
      return status;
    });
  } catch (e) {
    await withUser(db, userId, (tx) => setStatus(tx, sessionId, "failed", { problems: [], warnings: [], dryRun: [], error: "Writing the recipe failed. Try again." })).catch(() => {});
    throw e;
  }
}

// ── Placement (docs/05: agent with best keyword / domain overlap, or a new agent) ──

/** Domains of each sub-agent's live (approved, verified) skill. Skills that fail verification are skipped. */
async function liveDomains(tx: Tx, subagentIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!subagentIds.length) return out;
  const live = await tx.select({ id: skills.id, subagentId: skills.subagentId }).from(skills)
    .where(and(inArray(skills.subagentId, subagentIds), eq(skills.status, "approved")));
  for (const s of live) {
    const v = await loadVerifiedSkill(tx, s.id).catch(() => null);
    if (v) out.set(s.subagentId, v.recipe.domains);
  }
  return out;
}

/** Score = keyword overlap (recipe intents/labels vs agent + sub-agent keywords, names, examples) + 3 × shared domains. */
export async function suggestPlacement(tx: Tx, recipe: Recipe): Promise<TeachPlacement> {
  const words = keywordTokens(recipeTexts(recipe));
  const agentRows = await tx.select({ id: agents.id, name: agents.name, keywords: agents.keywords }).from(agents);
  const subs = await tx.select({
    id: subagents.id, agentId: subagents.agentId, name: subagents.name, keywords: subagents.keywords, examples: subagents.examples,
  }).from(subagents);
  const domains = await liveDomains(tx, subs.map((s) => s.id));
  let best: TeachPlacement = { agentId: null, score: 0, keywords: [], domains: [] };
  for (const a of agentRows) {
    const mine = subs.filter((s) => s.agentId === a.id);
    const vocab = keywordTokens([a.name, ...a.keywords, ...mine.flatMap((s) => [s.name, ...s.keywords, ...s.examples])]);
    const kw = [...words].filter((w) => vocab.has(w));
    const dom = [...new Set(mine.flatMap((s) => domains.get(s.id) ?? []))].filter((d) => recipe.domains.includes(d));
    const score = kw.length + 3 * dom.length;
    if (score > best.score) best = { agentId: a.id, score, keywords: kw.slice(0, 8), domains: dom };
  }
  return best;
}

/** Sub-agent keywords for a taught skill: tokens of the recipe name (orchestrator routing, B7). */
export const subagentKeywords = (recipe: Recipe) => [...keywordTokens([recipe.name])].slice(0, 10);

/** Extension id from EXTENSION_ORIGIN (`chrome-extension://<id>`), or null when unset / not an extension origin. */
export function extensionId(): string | null {
  const m = /^(?:chrome-)?extension:\/\/([a-p]{32})\/?$/.exec(process.env.EXTENSION_ORIGIN ?? "");
  return m?.[1] ?? null;
}
