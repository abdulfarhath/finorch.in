/**
 * #15: what the /api/v1 routes do, under RLS as the key's owner (every query runs in the tx of lib/api/handler.ts, so
 * another user's skill, run or file is simply not found). R2: values go in through scopeRunValues (the vault) and
 * never come out: responses carry ids, names, statuses and step wording built from labels only.
 *
 * An API run starts like the skill page's [Run] (chat/actions.ts startSubagentRun) in a NEW chat of the owner, so its
 * cards (needs-you, your_turn, the end card) show in the app and two API runs never fight over one chat slot. It
 * obeys every gate: the run's mode follows R12 (applyRunMode: a government portal is prepare-only), free mode is the
 * owner's own setting (lib/policy.ts), and Pay / gov Submit / OTP / captcha / card / PIN / DSC / EVC stay the owner's.
 */
import {
  and, asc, chats, createRun, defaultWorkSession, desc, eq, evidence, gateEvents, isNull, loadVerifiedSkill, nameChatOfRun, putTaskState, RunError,
  runs, runSteps, setChatAgentSkill, SkillIntegrityError, skills, subagents, type Tx,
} from "@orchesh/db";
import { isSessionValueName, zRunMode, type RunStatus } from "@orchesh/shared";
import { auditAs } from "../audit";
import { agentPalette } from "../cards/enrich";
import { downloadNameOf } from "../evidence-download";
import { applyRunMode } from "../gov";
import { appendCard } from "../orchestrator-chat";
import { setOrderAction, skillOrderAction } from "../order-action";
import { relearnDue } from "../engine/relearn";
import { loadSavedSubagents } from "../saved-subagents";
import { controlRun, runStatusChanged } from "../runs";
import { scopeRunValues } from "../start-values";
import { subagentStartUrl } from "../start-url";
import { stepLabel } from "../step-label";
import { serverRuns } from "../browser/registry";
import type { ExtStart } from "../tell-extension";
import type { ApiRun, ApiRunStart } from "./contract";
import { ApiError } from "./handler";
import { apiStatus, ownerTask } from "./status";

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** `pan` -> `session.pan`; `session.pan` stays. */
export const valueName = (k: string) => (k.startsWith("session.") ? k : `session.${k}`);

// ── skills ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** Value names (and their labels) a verified skill types or chooses. Names only (R2). */
async function skillValues(tx: Tx, skillId: string): Promise<{ name: string; label: string }[]> {
  try {
    const sk = await tx.transaction((sp) => loadVerifiedSkill(sp, skillId)); // savepoint: a failure keeps the tx usable
    const out = new Map<string, string>();
    for (const st of sk.recipe.steps) {
      const v = st.op === "TYPE" || st.op === "SELECT" ? st.value : undefined;
      if (v && isSessionValueName(v) && !out.has(v)) out.set(v, sk.fieldmap[v]?.label || st.target?.label[0] || v.slice(8).replace(/_/g, " "));
    }
    return [...out].map(([name, label]) => ({ name, label }));
  } catch (e) {
    if (e instanceof SkillIntegrityError) return [];
    throw e;
  }
}

async function latestApprovedSkillId(tx: Tx, subagentId: string): Promise<string | null> {
  const [s] = await tx.select({ id: skills.id }).from(skills)
    .where(and(eq(skills.subagentId, subagentId), eq(skills.status, "approved"))).orderBy(desc(skills.version)).limit(1);
  return s?.id ?? null;
}

export async function listSkills(tx: Tx) {
  const rows = await loadSavedSubagents(tx);
  const data = [];
  for (const r of rows) {
    const skillId = await latestApprovedSkillId(tx, r.subagentId);
    data.push({ id: r.subagentId, name: r.name, agent: r.agentName, values: skillId ? await skillValues(tx, skillId) : [], last_run_at: r.lastRunAt });
  }
  return { data };
}

// ── runs ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The API view of one run (RLS: not found = not this user's). */
export async function apiRun(tx: Tx, runId: string, browser?: ApiRun["browser"]): Promise<ApiRun> {
  const [r] = await tx.select().from(runs).where(eq(runs.id, runId)).limit(1);
  if (!r) throw new ApiError("not_found", "Run not found.");
  const [gate] = await tx.select({ kind: gateEvents.kind, openedAt: gateEvents.openedAt }).from(gateEvents)
    .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt))).limit(1);
  const [sk] = r.skillId ? await tx.select({ subagentId: skills.subagentId }).from(skills).where(eq(skills.id, r.skillId)).limit(1) : [];
  return {
    id: r.id, skill_id: sk?.subagentId ?? null, status: apiStatus(r.status as RunStatus), needs_owner: ownerTask(r.status as RunStatus, gate ?? null, r.updatedAt),
    mode: r.mode, created_at: r.createdAt.toISOString(), ended_at: iso(r.endedAt),
    browser: browser ?? (serverRuns.get(r.id, r.userId) ? "server" : r.startedAt ? "owner" : "waiting"),
  };
}

export async function runDetailView(tx: Tx, runId: string) {
  const run = await apiRun(tx, runId);
  const [r] = await tx.select({ skillId: runs.skillId }).from(runs).where(eq(runs.id, runId)).limit(1);
  const steps = await tx.select().from(runSteps).where(eq(runSteps.runId, runId)).orderBy(asc(runSteps.position), asc(runSteps.createdAt));
  const words = new Map<string, string>();
  if (r?.skillId && steps.length) {
    try {
      const sk = await tx.transaction((sp) => loadVerifiedSkill(sp, r.skillId!));
      for (const st of sk.recipe.steps) {
        const v = st.op === "TYPE" || st.op === "SELECT" ? st.value : undefined;
        const w = stepLabel({ op: st.op, valueLabel: v ? sk.fieldmap[v]?.label || v : undefined, targetLabel: st.target?.label[0] });
        if (w) words.set(st.id, w);
      }
    } catch (e) {
      if (!(e instanceof SkillIntegrityError)) throw e;
    }
  }
  return {
    run,
    steps: steps.map((s) => ({
      position: s.position, label: words.get(s.stepId) ?? `step ${s.stepId}`.slice(0, 80),
      status: s.ok === true ? "done" : s.ok === false ? "failed" : "running", by: s.method ?? "code", at: s.createdAt.toISOString(),
    })),
  };
}

/** Where an API run is started after commit. Default: the FINORCH browser (lib/api/launch.ts); the bench swaps it. */
export type Launcher = (userId: string, start: ExtStart) => Promise<{ ok: boolean }>;

/**
 * Starts a run of a saved skill with named values. Returns the run and the extension start message (no values in
 * it: a title, the start page, an agent palette).
 */
// shortcut: the same steps as chat/actions.ts startSubagentRun, not one shared function — upgrade: move startSubagentRun to a lib module (SHORTCUTS 323)
export async function startApiRun(tx: Tx, a: { userId: string; keyId: string; keyPrefix: string; body: ApiRunStart }): Promise<{ run: ApiRun; start: ExtStart }> {
  if (a.body.workflow_id) throw new ApiError("workflows_not_available", "Workflows are not available yet. Start a skill with skill_id.");
  const subagentId = a.body.skill_id!;
  const [s] = await tx.select({ name: subagents.name, agentId: subagents.agentId }).from(subagents).where(eq(subagents.id, subagentId)).limit(1);
  if (!s || !(await latestApprovedSkillId(tx, subagentId))) throw new ApiError("not_found", "Skill not found.");
  if (await relearnDue(tx, subagentId)) throw new ApiError("conflict", "This skill's steps stopped working. Learn it again in the app first.");
  // Its own chat (cards, needs-you), made WITHOUT pointing the owner's default work session at it (review LOW7):
  // cards the app writes by session keep landing in the chat the owner is using, not in this background one.
  const [chat] = await tx.insert(chats).values({ userId: a.userId }).returning({ id: chats.id });
  const chatId = chat!.id;
  const session = await defaultWorkSession(tx, { userId: a.userId });
  let created;
  try {
    created = await createRun(tx, { userId: a.userId, sessionId: session.id, chatId, mode: zRunMode.enum.replay, subagentId });
  } catch (e) {
    if (e instanceof RunError) throw new ApiError(e.code === "not_found" ? "not_found" : "conflict", e.message);
    throw e;
  }
  await tx.update(runs).set({ publicApiKeyId: a.keyId }).where(eq(runs.id, created.id));
  await setOrderAction(tx, created.id, await skillOrderAction(tx, subagentId));
  const values = Object.fromEntries(Object.entries(a.body.values ?? {}).map(([k, v]) => [valueName(k), v]));
  const scoped = await scopeRunValues(tx, { sessionId: session.id, runId: created.id, keepRunId: null, chatId, values });
  // A bad value refuses the start (the savepoint rolls the run back); the reason names the value, never holds it.
  if (scoped.errors.length) throw new ApiError("bad_request", scoped.errors.map((x) => `${x.key}: ${x.error}`).join(" ").slice(0, 300));
  const mode = await applyRunMode(tx, created);
  await auditAs(tx, { userId: a.userId, actor: "api" }, "run.create", created.id, `api key ${a.keyPrefix} · subagent ${subagentId} · ${mode} · values ${scoped.given.join(" ") || "none"}`.slice(0, 500));
  await appendCard(tx, a.userId, "assistant", { t: "run_progress", v: 1, data: { runId: created.id } }, { chatId });
  const startUrl = await subagentStartUrl(tx, subagentId);
  await putTaskState(tx, { userId: a.userId, chatId, runId: created.id, goal: s.name, site: startUrl && URL.canParse(startUrl) ? new URL(startUrl).host : null, status: "open" });
  await nameChatOfRun(tx, created.id, s.name, { onlyEmpty: true });
  await setChatAgentSkill(tx, chatId, { subagentId });
  const who = await agentPalette(tx, s.agentId);
  const start: ExtStart = { run_id: created.id, mode, title: s.name.slice(0, 80), ...(who ? { who } : {}), ...(startUrl ? { start_url: startUrl } : {}) };
  return { run: await apiRun(tx, created.id, "waiting"), start };
}

/** Cancel = the owner's stop (controlRun): the gateway closes the run's socket after commit. */
export async function cancelApiRun(tx: Tx, a: { userId: string; keyPrefix: string; runId: string }, after: (fn: () => void) => void): Promise<ApiRun> {
  await apiRun(tx, a.runId); // not found first (RLS)
  try {
    const r = await controlRun(tx, { userId: a.userId, actor: "api" }, a.runId, "stop");
    after(() => runStatusChanged(r.id, r.status));
  } catch (e) {
    if (e instanceof RunError) throw new ApiError(e.code === "not_found" ? "not_found" : "conflict", e.message);
    throw e;
  }
  await auditAs(tx, { userId: a.userId, actor: "api" }, "run.cancel", a.runId, `api key ${a.keyPrefix}`);
  return apiRun(tx, a.runId);
}

// ── files ────────────────────────────────────────────────────────────────────────────────────────────────────────

const fileName = (r: { id: string; kind: string; s3Key: string }) => (r.kind === "download" && downloadNameOf(r.s3Key)) || `${r.kind}-${r.id.slice(-4)}`;

export async function listRunFiles(tx: Tx, runId: string) {
  await apiRun(tx, runId);
  const rows = await tx.select({ id: evidence.id, kind: evidence.kind, s3Key: evidence.s3Key, at: evidence.createdAt }).from(evidence)
    .where(eq(evidence.runId, runId)).orderBy(asc(evidence.createdAt));
  return { data: rows.map((r) => ({ id: r.id, kind: r.kind, name: fileName(r), created_at: r.at.toISOString() })) };
}

export async function runFile(tx: Tx, runId: string, fileId: string) {
  const [r] = await tx.select({ id: evidence.id, kind: evidence.kind, s3Key: evidence.s3Key, sha256: evidence.sha256 }).from(evidence)
    .where(and(eq(evidence.id, fileId), eq(evidence.runId, runId))).limit(1);
  if (!r) throw new ApiError("not_found", "File not found.");
  return { ...r, name: fileName(r) };
}
