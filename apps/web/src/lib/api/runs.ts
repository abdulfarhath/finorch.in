/**
 * #15: what the /api/v1 routes do, under RLS as the key's owner (every query runs in the tx of lib/api/handler.ts, so
 * another user's skill, run or file is simply not found). R2: values go in through scopeRunValues (the vault) and
 * never come out: responses carry ids, names, statuses and step wording built from labels only.
 *
 * An API run starts like the skill page's [Run] (chat/actions.ts startSubagentRun) in a NEW chat of the owner, so its
 * cards (needs-you, your_turn, the end card) show in the app and two API runs never fight over one chat slot. It
 * obeys every gate: the run's mode follows R12 (applyRunMode: a government portal is prepare-only), free mode is the
 * owner's own setting (lib/policy.ts), and Pay / gov Submit / OTP / captcha / card / PIN / DSC / EVC stay the owner's.
 * D-integ-api: a `workflow_id` starts a workflow run (lib/workflows/engine.ts); its id is read, canceled and listed for
 * files through the same routes, in the same run shape (`kind: "workflow"`, its blocks as steps).
 */
import {
  and, asc, chats, createRun, defaultWorkSession, desc, eq, evidence, gateEvents, inArray, isNull, loadVerifiedSkill, nameChatOfRun, putTaskState, NoCreditsError, RunError,
  runs, runSteps, setChatAgentSkill, SkillIntegrityError, skills, subagents, WorkflowIntegrityError, workflowRuns, workflowVersions, type Tx,
} from "@orchesh/db";
import { isSessionValueName, zRunMode, zWorkflowDefinition, type RunStatus, type RunWhere } from "@orchesh/shared";
import { placeNoCard } from "../browser/start-place";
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
import type { ExtStart } from "../tell-extension";
import type { ApiRun, ApiRunStart } from "./contract";
import { ApiError } from "./handler";
import { apiStatusOf, ownerTask, submitOwed, workflowApiStatus } from "./status";
import { startWorkflowRun, stopWorkflowRun, WorkflowError } from "../workflows/engine";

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

type WfRow = typeof workflowRuns.$inferSelect;

/** A skill run, or (D-integ-api) a workflow run: ids of both are uuidv7, so one id names one of them. RLS: not found = not this user's. */
async function findRun(tx: Tx, runId: string): Promise<{ skill: typeof runs.$inferSelect } | { workflow: WfRow }> {
  const [r] = await tx.select().from(runs).where(eq(runs.id, runId)).limit(1);
  if (r) return { skill: r };
  const [w] = await tx.select().from(workflowRuns).where(eq(workflowRuns.id, runId)).limit(1);
  if (w) return { workflow: w };
  throw new ApiError("not_found", "Run not found.");
}

const openGateOf = async (tx: Tx, runId: string) =>
  (await tx.select({ kind: gateEvents.kind, openedAt: gateEvents.openedAt }).from(gateEvents)
    .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt))).limit(1))[0] ?? null;

/** G4: `runs.where` is read with the row (RLS), the same in every web process. */
const browserOf = (r: { where: string; startedAt: Date | null }): ApiRun["browser"] =>
  r.where === "server" ? "server" : r.startedAt ? "owner" : "waiting";

/** The skill runs a workflow run started, oldest first (RLS). */
const childRunIds = (w: WfRow) => [...new Set(w.blocks.flatMap((b) => b.runIds ?? []))];

/** The API view of one run (RLS: not found = not this user's). */
export async function apiRun(tx: Tx, runId: string, browser?: ApiRun["browser"]): Promise<ApiRun> {
  const found = await findRun(tx, runId);
  if ("workflow" in found) return apiWorkflowRun(tx, found.workflow, browser);
  const r = found.skill;
  const gate = await openGateOf(tx, runId);
  const [sk] = r.skillId ? await tx.select({ subagentId: skills.subagentId }).from(skills).where(eq(skills.id, r.skillId)).limit(1) : [];
  const status = apiStatusOf(r.status as RunStatus, submitOwed(r));
  return {
    id: r.id, kind: "skill", skill_id: sk?.subagentId ?? null, workflow_id: null, status,
    needs_owner: ownerTask(status, r.status as RunStatus, gate, r.endedAt ?? r.updatedAt),
    mode: r.mode, created_at: r.createdAt.toISOString(), ended_at: iso(r.endedAt), browser: browser ?? browserOf(r),
  };
}

/**
 * D-integ-api: a workflow run in the API's run shape. Status: the workflow run's own, except that a workflow whose skill
 * run ended still owing the owner's government Submit is needs_owner (SUBMIT), never done. needs_owner names the open
 * gate of the current block's waiting skill run (else OWNER: a question of the workflow in the app).
 */
// The engine holds the block of an owed government run for the owner (executors.ts / loop.ts finish: waiting_owner whatever its
// onFail, SHORTCUTS 376 closed, D-integ-review1 M1); the API says needs_owner (SUBMIT) for it, whatever the workflow's status (M2).
async function apiWorkflowRun(tx: Tx, w: WfRow, browser?: ApiRun["browser"]): Promise<ApiRun> {
  const ids = childRunIds(w);
  const kids = ids.length ? await tx.select().from(runs).where(inArray(runs.id, ids)) : [];
  const owedKid = kids.find((k) => k.status === "done" && submitOwed(k));
  const status = workflowApiStatus(w.status, !!owedKid);
  let needs: ApiRun["needs_owner"] = null;
  if (status === "needs_owner") {
    const cur = new Set(w.blocks[w.cursor]?.runIds ?? []);
    let task: ApiRun["needs_owner"] = null;
    for (const k of kids.filter((x) => cur.has(x.id))) {
      const t = ownerTask(apiStatusOf(k.status as RunStatus, submitOwed(k)), k.status as RunStatus, await openGateOf(tx, k.id), k.endedAt ?? k.updatedAt);
      if (t) { task = t; break; }
    }
    needs = task ?? (owedKid ? { kind: "SUBMIT", opened_at: (owedKid.endedAt ?? owedKid.updatedAt).toISOString() } : { kind: "OWNER", opened_at: w.updatedAt.toISOString() });
  }
  const last = kids.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).at(-1);
  return {
    id: w.id, kind: "workflow", skill_id: null, workflow_id: w.workflowId, status, needs_owner: needs, mode: "workflow",
    created_at: w.createdAt.toISOString(), ended_at: iso(w.endedAt), browser: browser ?? (last ? browserOf(last) : "waiting"),
  };
}

export async function runDetailView(tx: Tx, runId: string) {
  const run = await apiRun(tx, runId);
  if (run.kind === "workflow") return { run, steps: await workflowSteps(tx, runId) };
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

/** A workflow run's blocks as steps: the owner's block label (never a value), its status and kind. */
async function workflowSteps(tx: Tx, id: string) {
  const [w] = await tx.select().from(workflowRuns).where(eq(workflowRuns.id, id)).limit(1);
  if (!w) return [];
  const [v] = await tx.select({ definition: workflowVersions.definition }).from(workflowVersions).where(eq(workflowVersions.id, w.versionId)).limit(1);
  const def = zWorkflowDefinition.safeParse(v?.definition);
  const blocks = def.success ? def.data.blocks : [];
  return w.blocks.map((s, i) => {
    const b = blocks.find((x) => x.id === s.id) ?? blocks[i];
    return { position: i, label: (b?.label ?? `block ${s.id}`).slice(0, 80), status: s.status, by: b?.kind ?? "workflow", at: s.endedAt ?? s.startedAt ?? w.createdAt.toISOString() };
  });
}

/** Where an API run is started after commit. Default: the FINORCH browser (lib/api/launch.ts); the bench swaps it. */
/** `where`: the run's place (runs.where): only a run placed in the live browser is started there (D-startcard4). */
export type Launcher = (userId: string, start: ExtStart, o: { where: RunWhere }) => Promise<{ ok: boolean }>;

/**
 * Starts a run of a saved skill with named values. Returns the run and the extension start message (no values in
 * it: a title, the start page, an agent palette).
 */
// shortcut: the same steps as chat/actions.ts startSubagentRun, not one shared function — upgrade: move startSubagentRun to a lib module (SHORTCUTS 323)
export async function startApiRun(tx: Tx, a: { userId: string; keyId: string; keyPrefix: string; body: ApiRunStart }): Promise<{ run: ApiRun; start: ExtStart | null; where?: RunWhere }> {
  if (a.body.workflow_id) return { run: await startApiWorkflowRun(tx, { ...a, workflowId: a.body.workflow_id }), start: null };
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
    // D-startcard4 (SHORTCUTS 417 closed): no one can answer the card, so the Settings > Tasks place when it is one (the live
    // browser only when it is set up and its hold fits), else the user's own Chrome; the hold at start prices that place.
    const where = await placeNoCard(tx, a.userId, { subagentId, order: s.name });
    created = await createRun(tx, { userId: a.userId, sessionId: session.id, chatId, mode: zRunMode.enum.replay, subagentId, where });
  } catch (e) {
    if (e instanceof NoCreditsError) throw new ApiError("no_credits", e.message);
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
  return { run: await apiRun(tx, created.id, "waiting"), start, where: created.where };
}

const WORKFLOW_ERRORS = { not_found: "not_found", bad_value: "bad_request", conflict: "conflict", integrity: "conflict" } as const;

/**
 * D-integ-api: starts a run of the user's own workflow (its live approved and signed version, verified before the run and
 * before each block: R8) as the workflow page's [Run] does, trigger "api". The values are the workflow's start values BY
 * NAME (stored in the run's vault, typed by code; never echoed back). Its skill blocks start their own runs (executors.ts),
 * so nothing is launched here; those runs obey every gate as an API skill run does.
 */
// shortcut: no webhook event for a workflow run itself (its skill runs send their run.* events; clients poll GET for the workflow) — upgrade: a trigger on workflow_runs writing run.* outbox rows like 0040's (SHORTCUTS 377)
async function startApiWorkflowRun(tx: Tx, a: { userId: string; keyPrefix: string; workflowId: string; body: ApiRunStart }): Promise<ApiRun> {
  const values = Object.fromEntries(Object.entries(a.body.values ?? {}).map(([k, v]) => [valueName(k), v]));
  let id: string;
  try {
    id = (await startWorkflowRun(tx, a.userId, a.workflowId, { trigger: "api", values })).workflowRunId;
  } catch (e) {
    if (e instanceof WorkflowError) throw new ApiError(WORKFLOW_ERRORS[e.code], e.code === "not_found" ? "Workflow not found." : e.message.slice(0, 300));
    if (e instanceof WorkflowIntegrityError) throw new ApiError("conflict", "This workflow's saved version did not pass its check.");
    throw e;
  }
  await auditAs(tx, { userId: a.userId, actor: "api" }, "run.create", id, `api key ${a.keyPrefix} · workflow ${a.workflowId} · values ${Object.keys(values).join(" ") || "none"}`.slice(0, 500));
  return apiRun(tx, id);
}

/** Cancel = the owner's stop (controlRun; a workflow run: stopWorkflowRun, which stops its skill runs too). */
export async function cancelApiRun(tx: Tx, a: { userId: string; keyPrefix: string; runId: string }, after: (fn: () => void) => void): Promise<ApiRun> {
  const run = await apiRun(tx, a.runId); // not found first (RLS)
  if (run.kind === "workflow") {
    if (run.ended_at) throw new ApiError("conflict", "This run has already ended.");
    try {
      await stopWorkflowRun(tx, a.userId, a.runId);
    } catch (e) {
      if (e instanceof WorkflowError) throw new ApiError(WORKFLOW_ERRORS[e.code], e.message.slice(0, 300));
      throw e;
    }
    await auditAs(tx, { userId: a.userId, actor: "api" }, "run.cancel", a.runId, `api key ${a.keyPrefix}`);
    return apiRun(tx, a.runId);
  }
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

/** The skill run ids whose files belong to this API run: itself, or a workflow run's skill runs. */
async function fileRunIds(tx: Tx, runId: string): Promise<string[]> {
  const found = await findRun(tx, runId);
  return "workflow" in found ? childRunIds(found.workflow) : [runId];
}

export async function listRunFiles(tx: Tx, runId: string) {
  const ids = await fileRunIds(tx, runId);
  const rows = ids.length ? await tx.select({ id: evidence.id, kind: evidence.kind, s3Key: evidence.s3Key, at: evidence.createdAt }).from(evidence)
    .where(inArray(evidence.runId, ids)).orderBy(asc(evidence.createdAt)) : [];
  return { data: rows.map((r) => ({ id: r.id, kind: r.kind, name: fileName(r), created_at: r.at.toISOString() })) };
}

export async function runFile(tx: Tx, runId: string, fileId: string) {
  const ids = await fileRunIds(tx, runId);
  const [r] = ids.length ? await tx.select({ id: evidence.id, kind: evidence.kind, s3Key: evidence.s3Key, sha256: evidence.sha256 }).from(evidence)
    .where(and(eq(evidence.id, fileId), inArray(evidence.runId, ids))).limit(1) : [];
  if (!r) throw new ApiError("not_found", "File not found.");
  return { ...r, name: fileName(r) };
}
