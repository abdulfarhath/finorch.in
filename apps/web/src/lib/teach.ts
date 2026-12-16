/**
 * Teach, server side (B6.2, docs/05): bind hashes for the extension's local bind match, trace storage,
 * the recipe writer call, and the draft (checker + dry run + placement). Nothing here decrypts a value; bind hashes
 * are taken when a value is written (FX1.3). Values never reach the AI, a log or the draft (R2, R3, R10).
 */
import { randomBytes } from "node:crypto";
import { AiError, call } from "@orchesh/ai-proxy";
import { modelOpt } from "./ai/models";
import {
  type TeachDraft, type TeachPlacement, type TeachStatus, type Tx,
  agents, and, desc, eq, inArray, isNull, loadVerifiedSkill, profileBindHashes, profileValueRows, sessionNameOf, sessionNames, skills, subagents, teachSessions, withUser,
} from "@orchesh/db";
import { withoutAiSavesFile } from "./file-slot-name";
import { AI_CREDIT_TERMS, RUN_CREDITS_TERMS, type Binds, isSecretName, type Recipe, zAiPurpose, zBinds, zRecipe, zTrace, type Trace } from "@orchesh/shared";
import { blobStoreFromEnv } from "@orchesh/vault";
import { auditAs } from "./audit";
import { appDb } from "./db";
import type { TagOf } from "@orchesh/resolver";
import { normaliseSteps, pageOfTrace, tagsOfProfile, toFormat4 } from "./engine/learn-v4";
import { alignSteps, checkRecipe, dryRun, fieldmapVar, traceVar } from "./teach-check";
import { draftPlacement, placeSkill } from "./route-order";

class TeachError extends Error {}

export const traceBlobKey = (userId: string, sessionId: string) => `u/${userId}/teach/${sessionId}/trace.json`;

/**
 * `{ salt, binds }` for a teach session: the user's value salt and one hash per PROFILE value (CORE2-1: a recording
 * has no run, so the values it can match are the user's profile values; old session values are history), taken when
 * each value was written (nothing decrypts here, FX1.3). A demo teach session (no work session) gets a fresh salt and
 * no binds.
 */
export async function teachBinds(tx: Tx, userId: string, workSessionId: string | null): Promise<{ salt: string; binds: Binds }> {
  if (!workSessionId) return { salt: randomBytes(16).toString("hex"), binds: [] };
  const got = await profileBindHashes(tx, userId);
  return { salt: got.salt, binds: zBinds.parse(got.binds.slice(0, 1000)) };
}

/** CORE2-1: the value names a recording may bind (the user's profile values as `session.` names) and the session's files. */
async function teachNames(tx: Tx, userId: string, workSessionId: string | null): Promise<{ values: string[]; files: string[] }> {
  const { files } = await sessionNames(tx, workSessionId);
  const values = (await profileValueRows(tx, userId)).map((r) => sessionNameOf(r.name)).filter((n) => !isSecretName(n)).sort(); // J4
  return { values, files };
}

// ── Draft ──────────────────────────────────────────────────────────────────

const AI_MESSAGE: Record<AiError["code"], string> = {
  no_key: "Add your Anthropic API key in Settings, then write the recipe again.",
  cap_month: "Your monthly AI token limit is reached.",
  cap_brain: "The chat budget for today is used.",
  cap_run: "The token cap was reached.",
  cap_turns: "The AI turn cap was reached.",
  pii_blocked: "The trace looked like it held personal data, so it was not sent to the AI.",
  invalid_output: "The recipe writer returned an invalid recipe twice. Write it again or record again.",
  api: "The AI request failed. Try again.",
  api_rejected: "The AI service rejected the recipe request. Try again later.",
  no_credit: AI_CREDIT_TERMS.chat, // D-r15
  cap_credits: RUN_CREDITS_TERMS.stopFact.replace("Why it stopped: the task", "The task"),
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
          { purpose: zAiPurpose.enum.tidy, prompt: "recipe-writer", vars: { fieldmap: fieldmapVar(await teachNames(tx, userId, s.sessionId)), trace: traceVar(trace) }, schema: zRecipe, ...modelOpt("route") },
          { tx, userId },
        ));
      } catch (e) {
        if (!(e instanceof AiError)) throw e;
        await setStatus(tx, sessionId, "failed", { problems: [], warnings: [], dryRun: [], error: AI_MESSAGE[e.code] });
        await auditAs(tx, { userId, actor: "user" }, "teach.draft", sessionId, `failed:${e.code}`);
        return "failed" as const;
      }
      recipe = { ...recipe, steps: withoutAiSavesFile(recipe.steps) }; // round 6 L2: code alone sets saves_file
      // shortcut: checker failures are not sent back to the writer for one more try (only schema failures are, in ai-proxy) — upgrade: one re-ask with the problem list in a `{{checker}}` prompt slot (needs a prompt change + eval run)
      const aligned = alignSteps(recipe.steps, trace.events);
      const check = checkRecipe(recipe, trace, aligned);
      // CORE2-3 follow-up: the draft is format 4 by the same `toFormat4` as a learning run (start, {param} labels of the
      // user's profile values, page ids from the recording's snapshots). The checks above ran on the writer's steps.
      if (check.ok) recipe = teachFormat4(recipe, trace, await tagsOfProfile(tx, userId));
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

/** A Teach recipe as format 4 (no run: its start is the recording's first site). With no site: its steps normalised only. */
export function teachFormat4(recipe: Recipe, trace: Pick<Trace, "events">, tagOf: TagOf): Recipe {
  const host = recipe.domains[0];
  const nav = trace.events.find((e) => e.type === "NAVIGATE");
  const startUrl = nav?.type === "NAVIGATE" ? `https://${nav.host}/` : undefined;
  const v4 = toFormat4({ steps: recipe.steps, startUrl, host, pageOf: pageOfTrace(trace, host, tagOf), tagOf });
  return v4 ? { ...recipe, ...v4 } : { ...recipe, steps: normaliseSteps(recipe.steps, tagOf) };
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

/**
 * CORE2-5 RN-2 (replaces the keyword + domain overlap guess): the new skill goes under the chat's agent
 * (`chatAgentId`, chats.agent_id), else the one agent whose live skills already use the recipe's site, else no agent
 * (`agentId` null: ask once; until that card exists the caller falls back as before). lib/route-order.ts placeSkill.
 */
export async function suggestPlacement(tx: Tx, recipe: Recipe, chatAgentId: string | null = null): Promise<TeachPlacement> {
  const subs = await tx.select({ id: subagents.id, agentId: subagents.agentId }).from(subagents).where(isNull(subagents.mergedInto));
  const domains = await liveDomains(tx, subs.map((s) => s.id));
  const onSite = subs.filter((s) => (domains.get(s.id) ?? []).some((d) => recipe.domains.includes(d)));
  const p = placeSkill({ chatAgentId, siteAgentIds: onSite.map((s) => s.agentId) });
  if (!("agentId" in p)) return { agentId: null, score: 0, keywords: [], domains: [] };
  const dom = [...new Set(onSite.filter((s) => s.agentId === p.agentId).flatMap((s) => domains.get(s.id) ?? []))].filter((d) => recipe.domains.includes(d));
  return { agentId: p.agentId, score: 1, keywords: [], domains: dom };
}

/**
 * D-rev20 (review 8): where a learning run's draft waits, and the agents to ask about once (lib/route-order.ts
 * draftPlacement): the chat's agent, else the one agent of the site, else the first candidate + `ask`. `create`: the
 * user has no agent yet. Names are for the result card's choice (ids and names only).
 */
export async function draftPlace(tx: Tx, recipe: Recipe, chatAgentId: string | null) {
  const subs = await tx.select({ id: subagents.id, agentId: subagents.agentId }).from(subagents).where(isNull(subagents.mergedInto));
  const domains = await liveDomains(tx, subs.map((s) => s.id));
  const onSite = subs.filter((s) => (domains.get(s.id) ?? []).some((d) => recipe.domains.includes(d)));
  const all = await tx.select({ id: agents.id, name: agents.name }).from(agents).orderBy(desc(agents.createdAt));
  const p = draftPlacement({ chatAgentId, siteAgentIds: onSite.map((s) => s.agentId), userAgentIds: all.map((a) => a.id) });
  if ("create" in p) return p;
  const names = new Map(all.map((a) => [a.id, a.name]));
  return { agentId: p.agentId, ask: p.ask ? p.ask.map((id) => ({ agentId: id, name: (names.get(id) ?? "agent").slice(0, 60) })) : null };
}

/** Extension id from EXTENSION_ORIGIN (`chrome-extension://<id>`), or null when unset / not an extension origin. */
export function extensionId(): string | null {
  const m = /^(?:chrome-)?extension:\/\/([a-p]{32})\/?$/.exec(process.env.EXTENSION_ORIGIN ?? "");
  return m?.[1] ?? null;
}
