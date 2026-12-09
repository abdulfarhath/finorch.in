/**
 * Everything the run page `/runs/[id]` shows (FX5.8, FX6.2): the training / replay progress, your turn, field review
 * and result screens. ONE module, ONE function (`loadRunView`), so the engine stream can match its data here.
 * Server only. Every read is under RLS (the tx comes from `withRequestUser`). No value is ever read or decrypted
 * (R2, R3): field review lists value NAMES, labels and sources only. The result is plain JSON (dates as ISO strings),
 * so the same object is rendered by the page and returned by the poll route `GET /api/runs/:id/view`.
 */
import { z } from "zod";
import {
  agents, aiUsage, and, auditLog, desc, eq, extensionSessions, isTerminal, loadVerifiedSkill, RUN_TRANSITIONS, runDetail,
  skills, sql, subagents, workSessions, type RunLoopState, type SessionValueSource, type Tx,
} from "@orchesh/db";
import { zRunStatus, type AiPurpose, type HandoverKind, type RunMode, type RunStatus } from "@orchesh/shared";
import type { AvatarWho } from "@/components/Avatar";
import { CHECK_FAILED } from "./engine/check-rules";
import { listEvidence } from "./evidence";
import { extractFileStore } from "./extract/file-store";
import { loadReview, ReviewError } from "./review";
import { runFieldMeta } from "./session-values";
import { loadAgents, loadYourTurn, type YourTurnItem } from "./shell-data";

const S = zRunStatus.enum;

/**
 * Keys the engine writes into `runs.loop_state` for this page (typed in `RunLoopState`, packages/db schema.ts; checked
 * here with zod because the column is jsonb). All optional: the page works without them.
 */
// shortcut: the engine keys for the run page live in runs.loop_state JSON (typed in RunLoopState, zod-checked here), not in columns — upgrade: columns or a run_meta table if they need querying
const zEngineKeys = z.object({
  /** Training: the draft skill the run's saved steps went into; the result links to /skills/save/<id>. */
  draftSkillId: z.uuid().optional().catch(undefined),
  /** Training: the explorer's guess of how many steps the task needs ("n of about m saved"). */
  stepsExpected: z.int().min(1).max(1000).optional().catch(undefined),
  /** Replay: saved steps that apply to this session (already written by the replay loop, D-29). */
  stepsTotal: z.int().min(0).max(1000).optional().catch(undefined),
  /** Host of the page the run is on now ("services.gst.gov.in"). */
  site: z.string().max(253).optional().catch(undefined),
  /** Receipt or reference number the result page shows (ARN, order id). Never a session value. */
  receiptRef: z.string().max(120).optional().catch(undefined),
  /** Value names (`session.x`) a training run typed; field review lists these. Missing = every session value. */
  valuesUsed: z.array(z.string().regex(/^session\.[a-z0-9_]+$/)).max(500).optional().catch(undefined),
  /** Per step (run_steps.step_id): the explorer's intent text, the tokens it used and who did it. */
  stepInfo: z.record(z.string().max(64), z.object({
    intent: z.string().max(120).optional().catch(undefined),
    /** CORE3-VALS: the step's name built by code (op + value label + target label); shown to the owner before `intent`. */
    label: z.string().max(160).optional().catch(undefined),
    tokens: z.int().min(0).optional().catch(undefined),
    by: z.enum(["ai", "you", "gate"]).optional().catch(undefined),
  })).optional().catch(undefined),
  /** Lane rules #9: the run ended by the owner's failure rule: its outcome words (a clean end, not a plain "done"). */
  ruleEnd: z.object({ id: z.string().max(64), outcome: z.string().max(60) }).optional().catch(undefined),
  /** Step the loop works on now (written by the loop today). */
  current: z.string().optional().catch(undefined),
});
type EngineLoopKeys = z.infer<typeof zEngineKeys>;
/** Compile-time check: every key read here is a `RunLoopState` key of the same type (one type for engine and page). */
type _SameKeys = Pick<RunLoopState, Exclude<keyof EngineLoopKeys, "current">> extends Omit<EngineLoopKeys, "current"> ? true : never;
const _sameKeys: _SameKeys = true;
void _sameKeys;

type RunScreen = "progress" | "your_turn" | "field_review" | "result";
type StepMethodWord = "ai" | "you" | "gate" | "replay" | "rule" | "repair";
export type StepState = "saved" | "done" | "working" | "failed" | "unfinished" | "your_turn" | "next";

interface RunViewStep {
  stepId: string;
  /** Plain step name: the code-built label (training), else the explorer intent, else the recipe intent (replay), else the step id. */
  intent: string;
  /** The explorer's own words for the step: a secondary field, never the owner-facing name when `intent` came from code. */
  aiIntent?: string;
  method: StepMethodWord | null;
  turns: number;
  tokens: number | null;
  state: StepState;
  /** failure_class of a failed step. */
  failure: string | null;
  /** Gate kind of a your-turn row. */
  gate: HandoverKind | null;
  ms: number | null;
  /** ISO time the your-turn row started waiting. */
  waitingSince: string | null;
  /** M13.3: evidence id of the saved step's masked thumbnail (GET /api/evidence/:id), null when it has none. */
  thumb: string | null;
}

export type FieldState = "filled" | "missing" | "fails" | "empty";
export interface ReviewField { name: string; label: string; source: SessionValueSource | null; state: FieldState }

export interface RunView {
  now: string;
  screen: RunScreen;
  run: {
    id: string;
    no: string;
    status: RunStatus;
    mode: RunMode;
    goal: string | null;
    live: boolean;
    startedAt: string | null;
    endedAt: string | null;
    createdAt: string;
    tokensTotal: number;
    activeHumanS: number;
    pauseReason: string | null;
  };
  subagent: { name: string; version: number | null; agent: string | null; subagentId: string } | null;
  who: AvatarWho;
  session: { id: string; title: string };
  extension: { connected: boolean; device: string | null };
  site: string | null;
  steps: RunViewStep[];
  stepsSaved: number;
  stepsDone: number;
  stepsExpected: number | null;
  gate: { kind: HandoverKind; stepId: string | null; openedAt: string } | null;
  review: { fields: ReviewField[]; filled: number; total: number; blocking: number; error: string | null } | null;
  result: {
    receiptRef: string | null;
    evidence: { id: string; kind: string; stepId: string | null; at: string }[];
    byMethod: { method: StepMethodWord; n: number }[];
    tokens: { purpose: AiPurpose; calls: number; input: number; output: number; cacheRead: number }[];
    failedStep: string | null;
    /** Feature #7: the files an extract step wrote in this run (name, kind, counts; never a value). Download: /api/extract/<id>. */
    files: { id: string; name: string; format: "csv" | "xlsx"; rows: number; problems: number }[];
    /** Lane rules #9: the owner's outcome words when a failure rule ended the run. */
    ruleEnd?: string | null;
    /** Lane rules #10: what the end check did not find ("Check failed: ..." from runs.outcome), or null. Owner's words only. */
    checkMissing?: string | null;
  } | null;
  draftSkillId: string | null;
  controls: {
    pause: boolean; resume: boolean; takeOver: boolean; stop: boolean; continue: boolean; confirm: boolean; runAgain: boolean;
  };
  yourTurn: YourTurnItem[];
}

/** Same short number as the shell ("run 0f3a"). */
const runNo = (id: string) => id.replace(/-/g, "").slice(-4);
/** An extension that called the server in the last 90 s counts as connected. */
// shortcut: "extension connected" = the user's latest extension session seen in the last 90 s, not this run's socket — upgrade: ask the gateway whether this run's socket is open
const CONNECTED_MS = 90_000;
const METHOD: Record<string, StepMethodWord> = { replay: "replay", cache: "replay", rule: "rule", ai: "ai", repair: "repair", human: "you" };

/** The latest pause reason (run.pause audit row), as the old run page showed it (A-45). */
async function pauseReason(tx: Tx, runId: string): Promise<string | null> {
  const [p] = await tx.select({ actor: auditLog.actor, target: auditLog.target }).from(auditLog)
    .where(and(eq(auditLog.action, "run.pause"), sql`${auditLog.target} like ${runId + "%"}`))
    .orderBy(desc(auditLog.seq)).limit(1);
  if (!p) return null;
  if (p.actor === "user") return "You paused it.";
  if (p.actor === "extension") return "Paused from the side panel.";
  return p.target?.slice(runId.length + 3) || "Paused by the run loop.";
}

/** Recipe intents of a replay run's verified skill; empty when the skill fails its check (the page still shows ids). */
async function recipeIntents(tx: Tx, skillId: string | null): Promise<Map<string, string>> {
  if (!skillId) return new Map();
  try {
    // shortcut: each poll of a replay run re-loads and re-verifies the skill only to name the steps — upgrade: cache step names per skill id in process
    const { recipe } = await loadVerifiedSkill(tx, skillId);
    return new Map(recipe.steps.map((s) => [s.id, s.intent]));
  } catch {
    return new Map();
  }
}

/**
 * Plain step names by step id, for cards that list steps (lib/cards/enrich.ts run_progress): the explorer's saved
 * intent (training, `runs.loop_state.stepInfo`), else the recipe intent (replay). Ids with no name are absent, so the
 * caller falls back to the id. Intents are the AI's own words about a step. They may quote the order text (already in the chat), never a value the
 * AI has not seen (R2).
 */
export async function stepNames(tx: Tx, run: { skillId: string | null; loopState: unknown }): Promise<Map<string, string>> {
  const parsed = zEngineKeys.safeParse(run.loopState ?? {});
  const names = await recipeIntents(tx, run.skillId);
  for (const [id, i] of Object.entries((parsed.success ? parsed.data.stepInfo : undefined) ?? {})) {
    if (i.label || i.intent) names.set(id, i.label || i.intent!);
  }
  return names;
}

async function loadReviewFields(
  tx: Tx, run: { id: string; skillId: string | null; sessionId: string }, keys: EngineLoopKeys,
): Promise<NonNullable<RunView["review"]>> {
  let fields: ReviewField[];
  if (run.skillId) {
    try {
      const r = await loadReview(tx, run.id);
      fields = r.pages.flatMap((p) => p.rows).map((f) => ({
        name: f.bind, label: f.label, source: f.source,
        state: f.check === "pass" ? "filled" : f.check === "fail" ? "fails" : f.check,
      }));
    } catch (e) {
      // ReviewError, SkillIntegrityError: fail closed, nothing to confirm.
      const error = e instanceof ReviewError ? e.message : "integrity";
      return { fields: [], filled: 0, total: 0, blocking: 1, error };
    }
  } else {
    // Training: the values the run typed (engine key), else every value the run can use (CORE2-1: its own, then the profile's).
    const meta = await runFieldMeta(tx, run.id);
    const names = keys.valuesUsed ?? [...meta.keys()];
    fields = names.map((name) => {
      const v = meta.get(name);
      return { name, label: v?.label || name, source: v?.source ?? null, state: !v ? "missing" : v.valid ? "filled" : "fails" };
    });
  }
  return {
    fields,
    filled: fields.filter((f) => f.state === "filled").length,
    total: fields.length,
    blocking: fields.filter((f) => f.state === "missing" || f.state === "fails").length,
    error: null,
  };
}

type EvidenceRow = Awaited<ReturnType<typeof listEvidence>>[number];

async function loadResult(
  tx: Tx, runId: string, userId: string, steps: RunViewStep[], keys: EngineLoopKeys, rows: EvidenceRow[], outcome: string | null,
): Promise<NonNullable<RunView["result"]>> {
  const evidence = rows
    .filter((e) => e.kind === "screenshot" || e.kind === "receipt") // F-18: masked screenshot before submit + receipt
    .map((e) => ({ id: e.id, kind: e.kind, stepId: e.stepId, at: e.createdAt.toISOString() }));
  const tokens = await tx.select({
    purpose: aiUsage.purpose,
    calls: sql<number>`count(*)::int`,
    input: sql<number>`coalesce(sum(${aiUsage.inputT}), 0)::int`,
    output: sql<number>`coalesce(sum(${aiUsage.outputT}), 0)::int`,
    cacheRead: sql<number>`coalesce(sum(${aiUsage.cacheReadT}), 0)::int`,
  }).from(aiUsage).where(eq(aiUsage.runId, runId)).groupBy(aiUsage.purpose).orderBy(aiUsage.purpose);
  const counts = new Map<StepMethodWord, number>();
  for (const s of steps) if (s.method && (s.state === "saved" || s.state === "done")) counts.set(s.method, (counts.get(s.method) ?? 0) + 1);
  return {
    receiptRef: keys.receiptRef ?? null,
    evidence,
    byMethod: [...counts].map(([method, n]) => ({ method, n })),
    tokens,
    failedStep: steps.find((s) => s.state === "failed")?.intent ?? null,
    files: await extractFiles(userId, runId),
    ruleEnd: keys.ruleEnd?.outcome ?? null,
    checkMissing: outcome?.startsWith(CHECK_FAILED) ? outcome.slice(CHECK_FAILED.length).replace(/^:\s*/, "").slice(0, 200) || null : null,
  };
}

/** Feature #7: the run's extract files, newest first. A store error is no reason to hide the result (the list is empty). */
async function extractFiles(userId: string, runId: string): Promise<NonNullable<RunView["result"]>["files"]> {
  try {
    return (await extractFileStore().listForRun(userId, runId))
      .map((f) => ({ id: f.id, name: f.name, format: f.name.endsWith(".csv") ? "csv" as const : "xlsx" as const, rows: f.rows, problems: f.problems }));
  } catch {
    return [];
  }
}

/** Loads the run page. Throws RunError("not_found") when the run is not the user's. */
export async function loadRunView(tx: Tx, runId: string): Promise<RunView> {
  const { run, steps: rows, gates } = await runDetail(tx, runId);
  const parsed = zEngineKeys.safeParse(run.loopState ?? {});
  const keys: EngineLoopKeys = parsed.success ? parsed.data : {};
  const now = new Date();
  const live = !isTerminal(run.status);

  const agentList = await loadAgents(tx);
  const [ctx] = run.skillId
    ? await tx.select({
      name: subagents.name, subagentId: subagents.id, version: skills.version, agent: agents.name, agentId: agents.id,
    })
      .from(skills).innerJoin(subagents, eq(subagents.id, skills.subagentId)).innerJoin(agents, eq(agents.id, subagents.agentId))
      .where(eq(skills.id, run.skillId))
    : [];
  const [session] = await tx.select({ id: workSessions.id, title: workSessions.title }).from(workSessions)
    .where(eq(workSessions.id, run.sessionId));
  const [ext] = await tx.select({ device: extensionSessions.deviceLabel, lastSeen: extensionSessions.lastSeen })
    .from(extensionSessions).where(eq(extensionSessions.status, "active"))
    .orderBy(sql`${extensionSessions.lastSeen} desc nulls last`).limit(1);

  const open = gates.find((g) => !g.closedAt) ?? null;
  const gateSteps = new Set(gates.map((g) => g.stepId).filter(Boolean));
  const intents = await recipeIntents(tx, run.skillId);
  const info = keys.stepInfo ?? {};
  // M13.3: a saved step's thumbnail = the screenshot whose step id names it (run_steps.saved_step_id, M13.1 slot rule).
  const evidenceRows = await listEvidence(tx, run.id);
  const thumbs = new Map(evidenceRows.filter((e) => e.kind === "screenshot" && e.stepId).map((e) => [e.stepId!, e.id]));

  const steps: RunViewStep[] = rows.map((s) => {
    const i = info[s.stepId];
    const gateHere = open && open.stepId === s.stepId ? open : null;
    const method: StepMethodWord | null =
      i?.by === "gate" || (gateSteps.has(s.stepId) && s.method !== "ai") ? "gate" : i?.by === "you" ? "you" : s.method ? METHOD[s.method]! : i?.by ?? null;
    const state: StepState = gateHere ? "your_turn"
      : s.ok === true ? (s.savedStepId ? "saved" : "done")
      : s.ok === false ? "failed"
      : live ? "working" : "unfinished";
    return {
      stepId: s.stepId,
      intent: i?.label || i?.intent || intents.get(s.stepId) || s.stepId,
      ...(i?.label && i.intent ? { aiIntent: i.intent } : {}),
      method, turns: s.aiTurns, tokens: i?.tokens ?? null, state,
      failure: s.ok === false ? s.failureClass : null,
      gate: gateHere ? gateHere.kind : null,
      ms: s.ms,
      waitingSince: gateHere ? gateHere.openedAt.toISOString() : null,
      thumb: s.ok === true && s.savedStepId ? thumbs.get(s.savedStepId) ?? null : null,
    };
  });
  // An open gate on a step that has no row yet: show it as the next row.
  if (open && !steps.some((s) => s.gate)) {
    steps.push({
      stepId: open.stepId ?? "gate", intent: (open.stepId && (info[open.stepId]?.intent || intents.get(open.stepId))) || open.kind,
      method: "you", turns: 0, tokens: null, state: "your_turn", failure: null, gate: open.kind, ms: null,
      waitingSince: open.openedAt.toISOString(), thumb: null,
    });
  }

  const screen: RunScreen = !live ? "result"
    : run.status === S.ready_to_submit ? "field_review"
    : open ? "your_turn"
    : "progress";
  const review = screen === "field_review" ? await loadReviewFields(tx, run, keys) : null;
  const result = screen === "result" ? await loadResult(tx, run.id, run.userId, steps, keys, evidenceRows, run.outcome ?? null) : null;
  const can = (to: RunStatus) => RUN_TRANSITIONS[run.status].includes(to);
  const agent = ctx ? agentList.find((o) => o.id === ctx.agentId) : undefined;

  return {
    now: now.toISOString(),
    screen,
    run: {
      id: run.id, no: runNo(run.id), status: run.status, mode: run.mode, goal: run.goal, live,
      startedAt: run.startedAt?.toISOString() ?? null, endedAt: run.endedAt?.toISOString() ?? null,
      createdAt: run.createdAt.toISOString(), tokensTotal: run.tokensTotal, activeHumanS: run.activeHumanS,
      pauseReason: run.status === S.paused ? await pauseReason(tx, run.id) : null,
    },
    subagent: ctx ? { name: ctx.name, version: ctx.version, agent: ctx.agent, subagentId: ctx.subagentId } : null,
    who: agent?.who ?? "gst",
    session: session ?? { id: run.sessionId, title: "" },
    extension: {
      connected: !!ext?.lastSeen && now.getTime() - ext.lastSeen.getTime() < CONNECTED_MS,
      device: ext?.device ?? null,
    },
    site: keys.site ?? null,
    steps,
    stepsSaved: rows.filter((s) => s.ok === true && s.savedStepId).length,
    stepsDone: rows.filter((s) => s.ok === true).length,
    stepsExpected: run.mode === "training" ? keys.stepsExpected ?? null : keys.stepsTotal ?? null,
    gate: open ? { kind: open.kind, stepId: open.stepId, openedAt: open.openedAt.toISOString() } : null,
    review,
    result,
    draftSkillId: run.status === S.done ? keys.draftSkillId ?? null : null,
    controls: {
      pause: live && run.status !== S.paused && can(S.paused),
      resume: run.status === S.paused,
      takeOver: run.status === S.running || run.status === S.queued,
      stop: can(S.stopped),
      continue: !!open && run.status === S.waiting_human,
      confirm: run.status === S.ready_to_submit && !!review && review.blocking === 0,
      runAgain: !live,
    },
    yourTurn: await loadYourTurn(tx, agentList),
  };
}
