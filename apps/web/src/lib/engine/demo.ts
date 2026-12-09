/**
 * FX5.7 (engine half): `demo` mode ("i will show you", F-03 b) keyed by run id. The extension records the user
 * (B5.8 recorder) and uploads the value-blind trace to POST /api/extension/runs/:id/trace once; here it becomes v3
 * saved steps (file format 4, CORE2-3 follow-up) with the existing recipe writer (one AI call), WITHOUT the old checker rule that blocked unlabeled or
 * unbound steps: a typed value that matched no session value becomes an ASK-style named value (`session.<field>`,
 * asked on a missing_data card), never a block (CARRY_OVER §3). Then the same draft + save_subagent as training.
 *
 * If the recipe writer fails, the steps are built by code from the trace events (one step per event) and the card says so.
 * PRIVACY: the trace holds element ids, roles, labels, bind names and value-blind snapshots only (zTrace).
 */
import { AiError, call } from "@orchesh/ai-proxy";
import { modelOpt } from "../ai/models";
import { eq, runs, withUser, type Tx } from "@orchesh/db";
import { fileSlotFromLabel, slotGuard, slotHoldsValue, withoutAiSavesFile, type ValueCheck } from "../file-slot-name";
import { isSessionFileName, isSessionValueName, labelOfName, zAiPurpose, zRecipe, type Recipe, type RecipeStep, type Trace, SKILL_MSG_TERMS } from "@orchesh/shared";
import { appDb } from "../db";
import { fieldmapVar, traceVar } from "../teach-check";
import { appendRunCard, runErrorCard as errorCard } from "./replay-cards";
import { writeDraft } from "./finish";
import { addAskedValue, runNames, runValueNames } from "../sessions";
import { actionStep, gateStep, labelsOf, nameFrom, stepIdOf } from "./step-saver";
import { pageOfTrace, tagsOfRun, type PageSeen } from "./learn-v4";
import { trainingStartUrl } from "../start-url";

/** Code-only steps from the trace (the fallback when the recipe writer fails). */
function stepsFromTrace(trace: Trace): RecipeStep[] {
  const out: RecipeStep[] = [];
  trace.events.forEach((e, i) => {
    const id = stepIdOf(out.length + 1);
    if (e.type === "NAVIGATE") return;
    if (e.type === "GATE") { out.push(gateStep(id, e.kind, e.page_sig)); return; }
    const el = e.snapshot.els.find((x) => x.id === e.target);
    const next = trace.events[i + 1];
    const labels = labelsOf(e.snapshot, el ?? { id: e.target, role: "button" });
    out.push(actionStep({
      id, intent: `${e.type.toLowerCase()} ${labels[0] ?? ""}`, page: e.page_sig, role: el?.role ?? "button", labels, op: e.type,
      value: e.type === "TYPE" || e.type === "SELECT" ? e.bind ?? "UNBOUND" : undefined,
      option: e.type === "SELECT" ? e.option : undefined,
      file: e.type === "UPLOAD" ? "file.upload" : undefined,
      expect: e.type === "CLICK" ? (next && next.page_sig !== e.page_sig ? { next_page: next.page_sig } : {}) : { state: "filled", no_field_error: true },
      by: "you",
    }));
  });
  return out;
}

/** Unbound / unknown names become asked session names; returns the asks for the missing_data card. */
export async function bindLeniently(tx: Tx, userId: string, runId: string, steps: RecipeStep[], keepBy = false) {
  const asks = new Map<string, string>();
  const have = new Map((await runValueNames(tx, runId)).map((v) => [v.name, v.filled])); // CORE2-1: the run's values
  // fix3 L-b: an upload slot is made from the control's label, so it gets the user-wide value check (built only when needed).
  // fix5 L-1: a step that already has a valid slot is re-slotted when that slot holds a value of the user.
  const needsSlot = steps.some((s) => s.op === "UPLOAD");
  const userCheck: ValueCheck = needsSlot ? await slotGuard(tx, userId, runId) : () => false;
  const out = steps.map((s): RecipeStep => {
    if (s.gate) return { ...s, by: "gate" };
    let step: RecipeStep = { ...s, by: keepBy && s.by ? s.by : "you" };
    if ((s.op === "TYPE" || (s.op === "SELECT" && s.option === undefined)) && (!s.value || s.value === "UNBOUND" || !isSessionValueName(s.value))) {
      const label = s.target?.label[0] ?? "value";
      const name = nameFrom("session", s.value && s.value !== "UNBOUND" ? s.value : label);
      step = { ...step, value: name };
      if (!have.get(name)) asks.set(name, label);
    } else if (s.value && isSessionValueName(s.value) && !have.get(s.value)) asks.set(s.value, s.target?.label[0] ?? labelOfName(s.value));
    if (s.op === "UPLOAD" && !(s.file && isSessionFileName(s.file) && !slotHoldsValue(s.file, userCheck))) step = { ...step, file: fileSlotFromLabel(s.target?.label[0] ?? "upload", userCheck, Number(/(\d+)$/.exec(s.id)?.[1]) || 1) };
    if (!step.target || step.target.label.length === 0) step = { ...step, target: { role: step.target?.role ?? "button", label: [`${step.target?.role ?? "button"} 1`] } };
    return step;
  });
  for (const [name, label] of asks) await addAskedValue(tx, { id: userId }, { runId, name, label });
  return { steps: out, asks: [...asks].map(([key, label]) => ({ key, label: label.slice(0, 120), type: "text" as const })) };
}

/** Turns an uploaded demo trace into the draft skill. Runs after the trace route answered (its own transactions). */
export async function demoToDraft(userId: string, runId: string, trace: Trace): Promise<void> {
  await withUser(appDb(), userId, async (tx) => {
    const [run] = await tx.select({ sessionId: runs.sessionId, goal: runs.goal, ls: runs.loopState }).from(runs).where(eq(runs.id, runId));
    if (!run) return;
    let recipe: Recipe | null = null;
    let note: string | undefined;
    try {
      ({ output: recipe } = await call(
        { purpose: zAiPurpose.enum.tidy, prompt: "recipe-writer", vars: { fieldmap: fieldmapVar(await runNames(tx, runId, run.sessionId)), trace: traceVar(trace) }, schema: zRecipe, ...modelOpt("route") },
        { tx, userId, runId, sessionId: run.sessionId, runTokenCap: Number.MAX_SAFE_INTEGER },
      ));
    } catch (e) {
      if (!(e instanceof AiError)) throw e;
      note = "The recipe writer failed, so the steps are named after what you clicked and typed.";
    }
    const raw = withoutAiSavesFile(recipe?.steps ?? stepsFromTrace(trace)); // round 6 L2: code alone sets saves_file
    const hosts = trace.events.flatMap((e) => (e.type === "NAVIGATE" ? [e.host.replace(/:\d+$/, "")] : []));
    const domains = [...(recipe?.domains ?? []), ...hosts, ...(run.ls.training?.domains ?? [])];
    // CORE2-3 follow-up (RC-5): the recording's value-blind snapshots name its pages (URL pattern + landmarks).
    const pageOf = pageOfTrace(trace, domains[0], await tagsOfRun(tx, runId));
    await stepsToDraft(tx, userId, runId, { steps: raw, domains: [...(recipe?.domains ?? []), ...hosts], name: recipe?.name, note, pageOf });
  });
}

/**
 * The shared end of the demo and Recorder-import paths (M14.2): lenient binding (unbound names become asked values,
 * a missing_data card), then the draft skill and the result card with the name field and [Save] (finish.ts).
 * `keepBy`: a step that says who did it keeps it (an import of an export); else every step is the user's.
 */
export async function stepsToDraft(
  tx: Tx, userId: string, runId: string,
  d: { steps: RecipeStep[]; domains: string[]; name?: string; note?: string; keepBy?: boolean; pageOf?: Record<string, PageSeen> },
): Promise<void> {
  const [run] = await tx.select({ sessionId: runs.sessionId, goal: runs.goal, ls: runs.loopState }).from(runs).where(eq(runs.id, runId));
  if (!run) return;
  if (!d.steps.length) {
    await appendRunCard(tx, userId, run.sessionId, errorCard(runId, SKILL_MSG_TERMS.demoNoSteps, "UNKNOWN", true));
    return;
  }
  const { steps, asks } = await bindLeniently(tx, userId, runId, d.steps, d.keepBy);
  const domains = [...new Set([...d.domains, ...(run.ls.training?.domains ?? [])])];
  if (!domains.length) {
    await appendRunCard(tx, userId, run.sessionId, errorCard(runId, "FINORCH does not know which site the recording was on. Record again with a start page.", "UNKNOWN", true));
    return;
  }
  if (asks.length) {
    await appendRunCard(tx, userId, run.sessionId, {
      t: "missing_data", v: 1, data: { runId, items: asks.slice(0, 10).map((a) => ({ ...a, label: `${a.label}: what you entered, so I can type it next time`.slice(0, 120) })) },
    });
  }
  const labels = new Map((await runValueNames(tx, runId)).map((v) => [v.name, v.label]));
  await writeDraft(tx, {
    userId, runId, sessionId: run.sessionId, goal: run.goal ?? d.name ?? "Demonstration", steps, domains,
    agentId: run.ls.training?.agentId, name: d.name, labels, note: d.note,
    // CORE2-3 follow-up: format 4 like a learning run (writeDraft -> toFormat4): start page, {param} labels, page ids.
    startUrl: trainingStartUrl(run.ls), pageOf: d.pageOf,
  });
}
