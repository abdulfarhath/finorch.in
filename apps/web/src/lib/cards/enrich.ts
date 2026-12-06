/**
 * Card enricher (FX4.2, TEMPLATES.md §2 / T4, R10): adds `facts` from the database to a checked card. The AI (or
 * code) only names ids; names, versions, last run, average tokens, site rules, counts and run progress come from
 * here. Ids that do not resolve (under RLS: the caller's own rows only) give null facts, never guessed ones.
 * Never reads or returns a session value (R2/R3): only names, sources and checks.
 *
 * Runs inside the caller's withRequestUser tx. Templates with no enrichment here keep no facts and the renderer
 * shows its "pending" line (see the shortcut below).
 */
import { runName } from "../list-format";
import {
  agents, and, asc, desc, eq, gateEvents, isNotNull, isNull, rules, runSteps, runs, sessionFiles, skills, sql, subagents,
  workSessions, type RunLoopState, type Tx,
} from "@orchesh/db";
import { ENUMS } from "@orchesh/shared";
import { parseTemplate, type TemplateCardValue } from "@/components/templates/parse";
import { seenLine } from "@/components/templates/say";
import type * as S from "@/components/templates/schemas";
import { isGovHost } from "../gov";
import { extractHosts } from "../site-check";
import { fieldReviewFacts, resultFacts, saveSubagentFacts } from "../engine/replay-cards";
import { loadDraft } from "../save-subagent";
import { stepNames } from "../run-view";

/** The replay run whose repair notes made this draft (runs.loop_state.drafted), when no run has it as skill_id. */
async function draftRun(tx: Tx, draftSkillId: string): Promise<string | null> {
  const [r] = await tx.select({ id: runs.id }).from(runs)
    .where(sql`${runs.loopState}->>'drafted' = ${draftSkillId}`).orderBy(desc(runs.createdAt)).limit(1);
  return r?.id ?? null;
}

type Palette = (typeof ENUMS.agentPalette)[number];
type Facts<D> = D extends { facts?: infer F } ? NonNullable<F> : never;

/** Short run number for readouts ("run #0f3a"). */
export const runNo = (id: string) => id.replace(/-/g, "").slice(-4);
// Named by the run's order, never its id letters: "run aeea, open whatsapp ..." read as if "aeea" were a saved skill.
const runLabel = (r: { subagent: string | null; goal: string | null }) => `run ${runName(r)}`;
/** Replay token range shown before a soldier exists (TEMPLATES.md 3.4 / 3.9 "about 0–2k tokens"). */
// shortcut: replay token range is the plan's fixed estimate — upgrade: average of the officer's replay runs (ai_usage) once there are some
const REPLAY_TOKENS = { min: 0, max: 2000 };
/** Upload types the guide upload accepts (chat `uploadGuide`). */
export const GUIDE_UPLOAD_TYPES = ["txt", "md", "pdf"];

/** Ids in cards are plain strings (AI or stored); only a uuid is looked up, so a bad id never reaches SQL. */
const isUuid = (s: string | null | undefined): s is string => !!s && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// ── lookups ─────────────────────────────────────────────────────────────────

type AgentRow = { id: string; name: string; slug: string };

async function agentList(tx: Tx): Promise<AgentRow[]> {
  return tx.select({ id: agents.id, name: agents.name, slug: agents.slug }).from(agents).orderBy(asc(agents.createdAt));
}

/** Officer palette: its slug when it is a palette name, else by creation order (same rule as the shell). */
const paletteAt = (list: AgentRow[], i: number): Palette => {
  const slug = list[i]?.slug;
  const p = ENUMS.agentPalette;
  return (p as readonly string[]).includes(slug ?? "") ? (slug as Palette) : p[((i % p.length) + p.length) % p.length]!;
};

function agentFacts(list: AgentRow[], id: string | null | undefined) {
  const i = list.findIndex((a) => a.id === id);
  return i < 0 ? null : { name: clip(list[i]!.name, 120), palette: paletteAt(list, i) };
}

/** An officer's palette (avatar colours), or undefined for an unknown id. */
export async function agentPalette(tx: Tx, agentId: string | null | undefined): Promise<Palette | undefined> {
  return agentFacts(await agentList(tx), agentId)?.palette;
}

/** Every agent with its palette, in creation order (the dispatch diagram, loop 7.2). */
export async function agentPalettes(tx: Tx): Promise<{ id: string; name: string; palette: Palette }[]> {
  const list = await agentList(tx);
  return list.map((a, i) => ({ id: a.id, name: clip(a.name, 40), palette: paletteAt(list, i) }));
}

/** The palette the next new officer takes (`nextPalette` in save_subagent). */
export async function nextAgentPalette(tx: Tx): Promise<{ palette: Palette; slugTaken: (slug: string) => boolean }> {
  const list = await agentList(tx);
  return { palette: paletteAt([], list.length), slugTaken: (slug) => list.some((a) => a.slug === slug) };
}

/** Soldier facts: latest version (signed one first), last run, average tokens of finished runs. */
async function subagentFacts(tx: Tx, id: string) {
  if (!isUuid(id)) return null;
  const [s] = await tx.select({ id: subagents.id, name: subagents.name, agentId: subagents.agentId })
    .from(subagents).where(eq(subagents.id, id)).limit(1);
  if (!s) return null;
  const [signed] = await tx.select({ version: skills.version }).from(skills)
    .where(and(eq(skills.subagentId, id), eq(skills.status, "approved"), isNotNull(skills.approvedAt), isNotNull(skills.kmsSignature)))
    .orderBy(desc(skills.version)).limit(1);
  const [any] = signed ? [signed] : await tx.select({ version: skills.version }).from(skills)
    .where(eq(skills.subagentId, id)).orderBy(desc(skills.version)).limit(1);
  const [r] = await tx.select({
    last: sql<string | null>`max(${runs.createdAt})`,
    avg: sql<number | null>`round(avg(${runs.tokensTotal}) filter (where ${runs.status} = 'done'))::int`,
  }).from(runs).innerJoin(skills, eq(skills.id, runs.skillId)).where(eq(skills.subagentId, id));
  return {
    agentId: s.agentId,
    facts: {
      name: clip(s.name, 120),
      version: any?.version ?? 1,
      signed: !!signed,
      status: signed ? ("ready" as const) : ("draft" as const),
      lastRunAt: r?.last ? new Date(r.last).toISOString() : null,
      avgTokens: r?.avg ?? null,
    },
  };
}

const hostOf = (url: string | undefined) => {
  if (!url || !URL.canParse(url)) return null;
  return new URL(url).hostname.toLowerCase();
};

/** The confirmed rule for a host (action `*` first), or the fixed R11 rule for a government portal. */
async function siteRule(tx: Tx, host: string | null) {
  if (!host) return null;
  const rows = await tx.select({ action: rules.action, verdict: rules.verdict }).from(rules)
    .where(and(eq(rules.domain, host), isNotNull(rules.approvedAt)));
  const r = rows.find((x) => x.action === "*") ?? rows[0];
  if (r) return { domain: host, action: r.action === "*" ? "every step" : clip(r.action.replace(/_/g, " "), 120), verdict: r.verdict };
  return isGovHost(host) ? { domain: host, action: "submit", verdict: "human" as const } : null;
}

async function runHead(tx: Tx, runId: string | undefined) {
  if (!isUuid(runId)) return null;
  const [r] = await tx.select({
    id: runs.id, status: runs.status, mode: runs.mode, goal: runs.goal, tokens: runs.tokensTotal,
    createdAt: runs.createdAt, startedAt: runs.startedAt, endedAt: runs.endedAt,
    subagent: subagents.name, agentId: subagents.agentId,
  }).from(runs)
    .leftJoin(skills, eq(skills.id, runs.skillId))
    .leftJoin(subagents, eq(subagents.id, skills.subagentId))
    .where(eq(runs.id, runId)).limit(1);
  return r ?? null;
}

const ENDED_RUN: ReadonlySet<string> = new Set(["done", "failed", "stopped"]);

const runTitle = (r: { subagent: string | null; goal: string | null }) => clip(r.subagent ?? r.goal ?? "training", 120);

/**
 * Owner 6 Dec 2026: the plan as a checklist. Items up to `planDone` are done; the next one is worked on now (spinner)
 * or, when the run waits for the user, is theirs ("you"); the rest are to do. A finished run ticks them all.
 */
function planFacts(ls: RunLoopState, status: string): { text: string; state: "todo" | "now" | "done" | "you" }[] {
  const plan = (ls.plan ?? []).slice(0, 8);
  const ended = status === "done";
  const waits = status === "waiting_human" || status === "ready_to_submit";
  const live = status === "running" || status === "queued" || waits;
  const done = Math.min(ls.planDone ?? 0, plan.length);
  // A step for the user ("You press Send") is theirs once every step before it is done.
  const mine = (i: number) => /^you\b/i.test(plan[i] ?? "");
  return plan.map((text, i) => ({
    text: clip(text, 120),
    state: ended || i < done ? "done" : i === done && live ? (waits || mine(i) ? "you" : "now") : "todo",
  }));
}

/**
 * M5 C6: the intent of the step a run works on now: training = the act sent (`inFlight.reason`, the explorer's
 * value-blind words), replay = the recipe intent of the step the loop looks at. null when none.
 */
function workingIntent(ls: RunLoopState | null | undefined, names: Map<string, string>): string | null {
  const t = ls?.training?.inFlight?.reason ?? (ls?.current ? names.get(ls.current) : undefined);
  return t ? clip(t, 120) : null;
}

/** M5 C4: the host the your_turn card names: the outside page while away (a Google sign-in), else the run's site. */
function turnSite(ls: RunLoopState | null | undefined): string | null {
  const tr = ls?.training;
  const host = (tr?.phase === "away" ? tr.away?.host : undefined) || ls?.site || tr?.domains[0];
  return host ? host.slice(0, 253) : null;
}

// ── per template ────────────────────────────────────────────────────────────

type Enricher = (tx: Tx, data: never) => Promise<unknown>;

const ENRICH: Partial<Record<TemplateCardValue["t"], Enricher>> = {
  agent_suggest: async (tx, d: S.AgentSuggestData): Promise<Facts<S.AgentSuggestData>> => {
    const list = await agentList(tx);
    const sub = await subagentFacts(tx, d.subagentId);
    return { agent: agentFacts(list, sub?.agentId ?? d.agentId), subagent: sub?.facts ?? null };
  },

  subagent_pick: async (tx, d: S.SubagentPickData): Promise<Facts<S.SubagentPickData>> => {
    const list = await agentList(tx);
    const out: Facts<S.SubagentPickData>["subagents"] = {};
    for (const o of d.options) {
      const s = await subagentFacts(tx, o.subagentId);
      const agent = s && agentFacts(list, s.agentId);
      if (s && agent) out[o.subagentId] = { ...s.facts, agent };
    }
    return { subagents: out };
  },

  agent_create: async (tx): Promise<Facts<S.AgentCreateData>> => {
    const list = await agentList(tx);
    // shortcut: no "closest officer" score yet — upgrade: score officers with the keyword router (orchestrator-keywords.ts) on taskText
    return { agentCount: list.length, closest: null };
  },

  teach: async (tx, d: S.TeachData): Promise<Facts<S.TeachData>> => {
    // A1: the start page's host, else the first site named in the order ("…, web.whatsapp.com").
    const host = hostOf(d.startUrl) ?? extractHosts(d.taskText)[0] ?? null;
    const rule = await siteRule(tx, host);
    return {
      agent: agentFacts(await agentList(tx), d.agentId),
      siteRule: rule,
      newSite: host && !rule ? host : null,
      replayTokens: REPLAY_TOKENS,
      uploadTypes: GUIDE_UPLOAD_TYPES,
    };
  },

  rule_confirm: async (tx, d: S.RuleConfirmData): Promise<Facts<S.RuleConfirmData>> => {
    const rows = await tx.select({ action: rules.action, verdict: rules.verdict, approvedAt: rules.approvedAt, termsHash: rules.termsHash, updatedAt: rules.updatedAt })
      .from(rules).where(eq(rules.domain, d.domain.toLowerCase()));
    const checked = rows.filter((r) => r.termsHash).map((r) => r.updatedAt.getTime());
    return {
      existingRules: rows.filter((r) => r.approvedAt).slice(0, 20).map((r) => ({ action: clip(r.action, 120), verdict: r.verdict })),
      lastCheckedAt: checked.length ? new Date(Math.max(...checked)).toISOString() : null,
    };
  },

  save_subagent: async (tx, d: S.SaveSubagentData): Promise<Facts<S.SaveSubagentData>> => {
    const list = await agentList(tx);
    // The draft's saved steps (replay-cards.ts saveSubagentFacts) when the draft and its run resolve.
    const draft = isUuid(d.draftSkillId) ? await loadDraft(tx, d.draftSkillId) : null;
    if (draft?.files) {
      const runId = draft.runId ?? (await draftRun(tx, d.draftSkillId));
      const agentId = d.placement.find((p) => p.agentId)?.agentId ?? draft.subagent.agentId;
      if (runId) return saveSubagentFacts(tx, runId, agentId, draft.files.recipe);
    }
    const map: Facts<S.SaveSubagentData>["agents"] = {};
    for (const p of d.placement) {
      const a = p.agentId ? agentFacts(list, p.agentId) : null;
      if (a && p.agentId) map[p.agentId] = a;
    }
    return { runLabel: TRAINING_LABEL, agents: map, nextPalette: paletteAt([], list.length), steps: [], replayTokens: REPLAY_TOKENS };
  },

  result: async (tx, d: S.ResultData): Promise<Facts<S.ResultData> | null> => (isUuid(d.runId) ? resultFacts(tx, d.runId) : null),

  field_review: async (tx, d: S.FieldReviewData): Promise<Facts<S.FieldReviewData> | null> => {
    if (!isUuid(d.runId)) return null;
    const [r] = await tx.select({ sessionId: runs.sessionId, loopState: runs.loopState }).from(runs).where(eq(runs.id, d.runId)).limit(1);
    // M10 I7: the site too (host only), so the review sentence says "Check it in WhatsApp, then press Send".
    return r ? { ...(await fieldReviewFacts(tx, d.runId, r.sessionId, d.fields)), site: turnSite(r.loopState) } : null;
  },

  missing_data: async (tx, d: S.MissingDataData): Promise<Facts<S.MissingDataData>> => {
    const r = await runHead(tx, d.runId);
    return { runLabel: r ? runLabel(r) : null };
  },

  error: async (tx, d: S.ErrorData): Promise<Facts<S.ErrorData>> => {
    const r = await runHead(tx, d.runId);
    return {
      runLabel: r ? runLabel(r) : null,
      stepNo: null,
      stepTitle: null,
      at: new Date().toISOString(),
      retryCount: 0,
      stopped: r ? r.status === "stopped" || r.status === "failed" : false,
      paused: r?.status === "paused",
    };
  },

  run_progress: async (tx, d: S.RunProgressData): Promise<Facts<S.RunProgressData> | null> => {
    const r = await runHead(tx, d.runId);
    if (!r) return null;
    const list = await agentList(tx);
    const steps = await tx.select({ stepId: runSteps.stepId, method: runSteps.method, ok: runSteps.ok })
      .from(runSteps).where(eq(runSteps.runId, r.id))
      .orderBy(sql`${runSteps.position} asc nulls last`, asc(runSteps.createdAt)).limit(200);
    const [ls] = await tx.select({ skillId: runs.skillId, loopState: runs.loopState }).from(runs).where(eq(runs.id, r.id)).limit(1);
    const names = ls ? await stepNames(tx, ls) : new Map<string, string>();
    const start = (r.startedAt ?? r.createdAt).getTime();
    const end = (r.endedAt ?? new Date()).getTime();
    return {
      runLabel: runLabel(r),
      title: runTitle(r),
      who: agentFacts(list, r.agentId)?.palette ?? ENUMS.agentPalette[0],
      mode: r.mode,
      status: r.status,
      // Step title = the saved step intent (training: the explorer's words; replay: the recipe), else the step id (as the run page).
      // shortcut: tokens per step are not split out — upgrade: join per-step ai_usage
      steps: steps.map((s, i) => ({
        no: i + 1,
        title: clip(names.get(s.stepId) || s.stepId, 120),
        method: s.method,
        status: s.ok === true ? ("done" as const) : s.ok === false ? ("failed" as const) : ("running" as const),
        tokens: null,
      })),
      totalSteps: steps.length,
      tokens: r.tokens,
      elapsedSec: Math.max(0, Math.round((end - start) / 1000)),
      now: r.status === "running" ? workingIntent(ls?.loopState, names) : null,
      ...(ls?.loopState?.plan?.length ? { plan: planFacts(ls.loopState, r.status) } : {}),
      // M12 J10: what the run looks at (value-blind), only while it is live.
      seen: ENDED_RUN.has(r.status) ? null : seenLine(ls?.loopState.training?.seen ?? (ls?.loopState.site ? {} : null), ls?.loopState.site),
    };
  },

  your_turn: async (tx, d: S.YourTurnData): Promise<Facts<S.YourTurnData> | null> => {
    const r = await runHead(tx, d.runId);
    if (!r) return null;
    const [g] = await tx.select({ openedAt: gateEvents.openedAt }).from(gateEvents)
      .where(and(eq(gateEvents.runId, r.id), isNull(gateEvents.closedAt))).orderBy(desc(gateEvents.openedAt)).limit(1);
    const [ls] = await tx.select({ loopState: runs.loopState }).from(runs).where(eq(runs.id, r.id)).limit(1);
    return {
      runLabel: runLabel(r),
      title: runTitle(r),
      who: agentFacts(await agentList(tx), r.agentId)?.palette ?? ENUMS.agentPalette[0],
      openedAt: (g?.openedAt ?? new Date()).toISOString(),
      deadlineAt: null,
      site: turnSite(ls?.loopState),
    };
  },

  file_card: async (tx, d: S.FileCardData): Promise<Facts<S.FileCardData> | null> => {
    const [f] = await tx.select({
      fileName: sessionFiles.fileName, mime: sessionFiles.mime, size: sessionFiles.size, createdAt: sessionFiles.createdAt,
      deleteAfter: workSessions.deleteAfter,
    }).from(sessionFiles).innerJoin(workSessions, eq(workSessions.id, sessionFiles.sessionId))
      .where(sql`${sessionFiles.id}::text = ${d.fileId}`).limit(1);
    if (!f) return null;
    return {
      name: clip(f.fileName, 200), type: clip(f.mime, 80), sizeBytes: f.size, source: "upload", fromLabel: null,
      uploadedAt: f.createdAt.toISOString(), deleteAfter: f.deleteAfter.toISOString(), masked: false,
    };
  },

  // shortcut: named server queries for `table.source` are not built; rows are only what the producer sent — upgrade: whitelist of named queries filling rows
  table: async (_tx, d: S.TableData): Promise<Facts<S.TableData>> => ({ total: d.rows.length }),
  compare: async (): Promise<Facts<S.CompareData>> => ({}),
  text: async (): Promise<Facts<S.TextData>> => ({}),
  // shortcut: chart is not enriched here (usage stream produces it) — upgrade: add its enricher next to these
};

const TRAINING_LABEL = "training run";

/**
 * Templates whose facts change while the card is on screen; re-enriched when the thread is read. M10 I7: field_review
 * too, so its sentence names the run's site (older cards were stored without it) and a field edit shows at once.
 * M12 J11: result too, so after [Save] the card says "Saved as <name>" (and older cards get the end sentence).
 */
export const LIVE_TEMPLATES: ReadonlySet<TemplateCardValue["t"]> = new Set(["run_progress", "your_turn", "field_review", "result"]);

/**
 * Adds DB facts to a checked card and checks the result with the stored schema. Any `facts` already on the card
 * are replaced (a producer never supplies facts). A card whose facts do not validate (a bug) is returned without.
 */
export async function enrichCard(tx: Tx, card: TemplateCardValue): Promise<TemplateCardValue> {
  const fn = ENRICH[card.t];
  const { facts: _old, ...data } = card.data as Record<string, unknown>;
  const base = { ...card, data };
  if (!fn) return base;
  const facts = await fn(tx, data as never);
  if (facts === null) return base;
  const r = parseTemplate({ t: card.t, v: card.v, data: { ...data, facts } });
  if (!r.ok) {
    console.error(`enrich: ${card.t} facts failed their schema`, r.error.slice(0, 300));
    return base;
  }
  return r.card;
}
