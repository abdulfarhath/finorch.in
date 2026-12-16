/**
 * M10 I1: the DB side of the brain's context (pure part: context.ts). Runs in the caller's RLS tx. Reads words,
 * card kinds, step intents, value NAMES and labels only: no session value reaches the brain (the value check is by bind
 * hash, lib/memory/server valueCheck). One exception in the code, not in the data: quality mode's repeat count
 * (qualityRunFacts) calls runRepeatCount, which DECRYPTS the run's repeat value inside the server to turn it into a number;
 * only that number is kept. It runs in a savepoint, so a SQL error there cannot abort the chat's transaction.
 */
import { endPageFor } from "./end-page";
import { freeModeHere } from "../policy";
import { asksBeforeSend } from "../memory/memory";
import { and, asc, chatAgentSkill, chatTaskStateOf, desc, eq, gateEvents, inArray, isNull, messages, rulesFor, runs, sql, subagents, type Tx } from "@orchesh/db";
import { extractFileStore } from "../extract/file-store";
import { labelOfName } from "@orchesh/shared";
import { NOT_KEPT } from "../chat-turn";
import { pageHasSecret } from "../engine/hints";
import { allowedHosts } from "../engine/explorer";
import { runRepeatCount } from "../engine/swapin";
import { qualityFirst } from "../policy";
import { siteKey } from "../memory/memory";
import { valueCheck } from "../memory/server";
import { connectorToolList } from "../connections/server";
import { parkedRunOf } from "./park";
import { isSetupStep } from "../engine/wait-kind";
import { BRAIN_TURNS, QUALITY_CHAT_ROWS, cardLine, type BrainFacts, type BrainRun, type BrainTurn, type IsValue } from "./context";

export type LoadedFacts = {
  facts: BrainFacts;
  isValue: IsValue;
  /** The chat has no task yet: the next run start is its first order. */
  first: boolean;
  runId: string | null;
  sessionId: string | null;
};

/** Fix allow-loop: a run waits for the user's allow only while the host has no allow rule. */
export const ruleWaits = (host: string, allowed: readonly string[]): boolean => !allowed.includes(host);

/** The run of a chat task as the brain sees it (status, steps done, what it waits for). */
async function brainRun(tx: Tx, runId: string): Promise<(BrainRun & { sessionId: string }) | null> {
  const [r] = await tx.select({ status: runs.status, mode: runs.mode, ls: runs.loopState, sessionId: runs.sessionId, userId: runs.userId }).from(runs).where(eq(runs.id, runId)).limit(1);
  if (!r) return null;
  const [g] = await tx.select({ kind: gateEvents.kind, stepId: gateEvents.stepId }).from(gateEvents).where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt))).limit(1);
  const tr = r.ls.training;
  // CORE3-VALS: the owner-facing name of a step is code's label (op + value label + element label) when it has one;
  // the explorer's intent is its own claim and may be wrong ("type chinnu in search" for a run id).
  const info = r.ls.stepInfo ?? {};
  const done = tr
    ? tr.steps.map((s) => info[s.id]?.label || s.intent).filter((s): s is string => !!s)
    : Object.values(r.ls.stepInfo ?? {}).map((i) => i.intent).filter((s): s is string => !!s);
  let waitingFor: BrainRun["waitingFor"];
  if (g && g.kind !== "MISSING_DATA") waitingFor = { kind: "gate", gate: g.kind, ...(g.kind === "SETUP" && isSetupStep(g.stepId) ? { step: g.stepId! } : {}) };
  else if (tr?.phase === "ask" && tr.ask?.length) waitingFor = { kind: "value", items: tr.ask.map((n) => ({ name: n, label: labelOfName(n) })) };
  else if (g?.kind === "MISSING_DATA") waitingFor = { kind: "gate", gate: "MISSING_DATA" };
  else if (tr?.phase === "stuck" && tr.stuck) waitingFor = { kind: "stuck", intent: tr.stuck.intent };
  else if (tr?.phase === "review" || r.status === "ready_to_submit") waitingFor = { kind: "review" };
  else if (tr?.phase === "away" && tr.away) waitingFor = { kind: "away", host: tr.away.host };
  // Fix allow-loop: "waits for the user to allow <host>" only while the host has no allow rule. A host that is already allowed
  // (free mode wrote the rule, the run is between its own OPEN tries) is not waiting for the user: say nothing false.
  else if (tr?.phase === "rule" && tr.rule && ruleWaits(tr.rule, await allowedHosts(tx))) waitingFor = { kind: "rule", host: tr.rule };
  const current = tr?.inFlight?.reason;
  const secretField = pageHasSecret(liveSnap(runId));
  const endPage = r.status === "done" ? endPageFor(runId) : undefined; // live run 7: the page a done run ended on
  const reads = r.status === "done" ? await runReads(tx, r.userId, runId) : []; // live run 10: what it read (code's done line only)
  return {
    status: r.status, mode: r.mode, sessionId: r.sessionId,
    ...(tr?.phase ? { phase: tr.phase } : {}),
    done: done.slice(-8),
    ...(tr?.steps.length && info[tr.steps.at(-1)!.id]?.label ? { lastStep: info[tr.steps.at(-1)!.id]!.label! } : {}),
    ...(current ? { current } : {}),
    ...(tr?.tries ? { tries: tr.tries } : {}),
    ...(tr?.inFlight?.op ? { op: tr.inFlight.op } : {}),
    ...(waitingFor ? { waitingFor } : {}),
    ...(tr?.hints?.length ? { hints: tr.hints } : {}),
    ...(secretField ? { secretField } : {}),
    ...(tr?.refused ? { refused: tr.refused } : {}),
    ...(endPage ? { endPage } : {}),
    ...(reads.length ? { reads } : {}),
  };
}

/**
 * Live run 10 (docs-three-pages): the answers of this run's extract cards (extract/step.ts `answerOf`: label + value pairs the
 * owner's card shows), oldest first. Read by code for the done line (context.ts readLine), never put in a prompt. RLS: own rows.
 */
async function runReads(tx: Tx, userId: string, runId: string): Promise<{ label: string; value: string }[][]> {
  // The run's files through the store seam (the database; a memory store in tests), then the cards that told each one.
  const ids = (await extractFileStore().listForRun(userId, runId).catch(() => [])).map((f) => f.id).slice(0, 12);
  if (!ids.length) return [];
  const rows = await tx.select({ card: messages.card }).from(messages)
    .where(inArray(sql`${messages.card}->'data'->'extract'->>'fileId'`, ids)).orderBy(asc(messages.createdAt)).limit(12);
  const out: { label: string; value: string }[][] = [];
  for (const r of rows) {
    const a = (r.card as { data?: { extract?: { answer?: unknown } } }).data?.extract?.answer;
    if (!Array.isArray(a)) continue;
    const pairs = a.filter((x): x is { label: string; value: string } => !!x && typeof x.label === "string" && typeof x.value === "string");
    if (pairs.length) out.push(pairs.map((x) => ({ label: x.label.slice(0, 120), value: x.value.slice(0, 600) })));
  }
  return out;
}

/**
 * D-rev10: the training loop's last page of this run (engine/training.ts keeps its live runs in this globalThis map,
 * same server process), read here so the chat knows the page has a password field. No page known: undefined.
 */
const liveSnap = (runId: string) =>
  (globalThis as unknown as { orcheshTraining?: Map<string, { snap?: { els: readonly { secret?: boolean }[] } }> }).orcheshTraining?.get(runId)?.snap;

/** Everything the brain reads for one chat: the last turns, the task, its run, the taught rules. */
export async function loadBrainFacts(tx: Tx, chatId: string): Promise<LoadedFacts> {
  const isValue = await valueCheck(tx);
  const quality = qualityFirst(); // Q7: OFF = today's last BRAIN_TURNS rows and no extra facts
  const rows = await tx.select({ role: messages.role, card: messages.card }).from(messages)
    .where(eq(messages.chatId, chatId)).orderBy(desc(messages.createdAt), desc(messages.id)).limit(quality ? QUALITY_CHAT_ROWS : BRAIN_TURNS);
  const turns: BrainTurn[] = rows.reverse().map((m) => {
    const c = (m.card ?? {}) as { t?: unknown; data?: { markdown?: unknown } };
    if (m.role === "user") return { role: "user", text: c.t === "text" && typeof c.data?.markdown === "string" ? c.data.markdown : cardLine(c, isValue) };
    return { role: "assistant", text: cardLine(c, isValue) };
  });
  const task = await chatTaskStateOf(tx, chatId);
  const run = task?.runId ? await brainRun(tx, task.runId) : null;
  const site = siteKey(task?.site);
  // D-free: with free mode ON the rules that ask before a send are not shown to the brain (nothing is deleted). No filter of its own:
  // policy.ts's freeModeHere + memory's asksBeforeSend, the same pair as rulesForUser.
  // TODO(free round 2/3): asksBeforeSend at 9e4c786 is the plain regex; free's next round makes it keep every ask rule the gate
  // classifier calls non-SUBMIT (pay, OTP, gov). This line then needs no change.
  const free = await freeModeHere(tx);
  const rules = (await rulesFor(tx, { site })).filter((m) => !(free && asksBeforeSend(m.text))).map((m) => m.text).slice(0, 12);
  const goal = task?.goal && task.goal !== NOT_KEPT ? task.goal : null;
  // M12 J7: the parked run's goal (paused for a side task); J9: the rolling summary of the older turns.
  const parked = await parkedRunOf(tx, chatId);
  const facts: BrainFacts = {
    turns, goal, site: task?.site ?? null, run: run ? stripSession(run) : null, rules,
    summary: task?.brainSummary ?? null, parked: parked ? parked.goal ?? "an earlier task" : null,
    // C1 (D-conn1): tool names and descriptions of the connected apps only (never a value or a token). In a
    // savepoint: a failure here (e.g. migration 0017 not applied yet) leaves the chat working without connectors.
    connectors: await tx.transaction((sp) => connectorToolList(sp)).catch(() => []),
    ...(quality ? { full: true, ...(await qualityRunFacts(tx, chatId, task?.runId ?? null)) } : {}),
  };
  return { facts, isValue, first: !task, runId: task?.runId ?? null, sessionId: run?.sessionId ?? null };
}

/** Q7: the saved skill's NAME in play (the chat's skill) and the open run's repeat count: a label and a number, no value. */
async function qualityRunFacts(tx: Tx, chatId: string, runId: string | null): Promise<{ skill: string | null; repeat: number | null }> {
  const cs = await chatAgentSkill(tx, chatId);
  const [sub] = cs?.subagentId ? await tx.select({ name: subagents.name }).from(subagents).where(eq(subagents.id, cs.subagentId)).limit(1) : [];
  const n = runId ? await tx.transaction((sp) => runRepeatCount(sp, runId)).catch(() => null) : null;
  return { skill: sub?.name ?? null, repeat: n && n.ok ? n.count : null };
}

function stripSession(r: BrainRun & { sessionId: string }): BrainRun {
  const { sessionId: _s, ...rest } = r;
  return rest;
}
