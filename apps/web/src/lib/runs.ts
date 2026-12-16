/** Route helpers for runs: pause / resume / stop from the web app and the extension (CONTRACT.md). */
import { z } from "zod";
import { endCover } from "./engine/cover";
import { resumePoint, NoCreditsError, RunError, transition, withUser, type Tx } from "@orchesh/db";
import { zRunStatus, type RunStatus } from "@orchesh/shared";
import { auditAs } from "./audit";
import { appDb } from "./db";
import { jsonNoStore, requireDevice } from "./device";
import { withRequestUser } from "./session";

const S = zRunStatus.enum;

export const zRunControl = z.enum(["pause", "resume", "stop"]);
type RunControl = z.infer<typeof zRunControl>;

/**
 * Applies a control action and audits it. Resume returns to waiting_human when a gate is still open
 * (R1: the human finishes the gate), else to running; the loop resumes after the last confirmed step.
 */
export async function controlRun(tx: Tx, who: { userId: string; actor: string }, runId: string, action: RunControl) {
  let to: RunStatus = action === "pause" ? S.paused : action === "stop" ? S.stopped : S.running;
  if (action === "resume" && (await resumePoint(tx, runId)).openGate) to = S.waiting_human;
  if (action !== "resume") await endCover(tx, runId); // EXT / D-cc2: a pause or stop ends a loop's one-Yes cover; a resume asks again
  const run = await transition(tx, runId, to);
  await auditAs(tx, who, `run.${action}`, runId, run.status);
  return run;
}

// Kept on globalThis so dev reloads share one listener set (same pattern as device.ts).
const g = globalThis as unknown as { orcheshRunStatus?: Set<(runId: string, status: RunStatus) => void> };
const listeners = (g.orcheshRunStatus ??= new Set());

/** Hook for the WS gateway (B4.2): on `stopped` close the run's socket with 1000, on `paused` stop sending `do`. */
export function onRunStatus(fn: (runId: string, status: RunStatus) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Call after the transaction commits. */
// shortcut: in-process listeners only; a gateway in another process is not told — upgrade: Postgres LISTEN/NOTIFY on run status.
export function runStatusChanged(runId: string, status: RunStatus) {
  for (const fn of listeners) fn(runId, status);
}

/** Expected refusals → JSON error response; anything else is rethrown (500, or Next's login redirect). */
export function runErrorResponse(e: unknown, headers?: HeadersInit): Response {
  // Credits plan: a start refused for credits is its own answer (402 + code NO_CREDITS), with the same plain words.
  if (e instanceof NoCreditsError) return Response.json({ error: e.message, code: e.errorCode }, { status: 402, headers });
  if (e instanceof RunError) return Response.json({ error: e.message }, { status: e.code === "not_found" ? 404 : 409, headers });
  throw e;
}

const zRunId = z.uuid();

/** POST handler for /api/runs/:id/{pause,resume,stop} (signed-in user). */
export const userRunControl = (action: RunControl) =>
  async (_req: Request, { params }: { params: Promise<{ id: string }> }) => {
    const id = zRunId.safeParse((await params).id);
    if (!id.success) return Response.json({ error: "Run not found." }, { status: 404 });
    try {
      const run = await withRequestUser((tx, user) => controlRun(tx, { userId: user.id, actor: "user" }, id.data, action));
      runStatusChanged(run.id, run.status);
      return Response.json({ status: run.status });
    } catch (e) {
      return runErrorResponse(e);
    }
  };

/** POST handler for /api/extension/runs/:runId/{pause,stop} (Bearer device token, no body; CONTRACT.md). */
export const deviceRunControl = (action: Extract<RunControl, "pause" | "stop">) =>
  async (req: Request, { params }: { params: Promise<{ runId: string }> }) => {
    const device = await requireDevice(req);
    if (device instanceof Response) return device;
    const id = zRunId.safeParse((await params).runId);
    if (!id.success) return jsonNoStore({ error: "not_found" }, 404);
    try {
      const run = await withUser(appDb(), device.userId, (tx) =>
        controlRun(tx, { userId: device.userId, actor: "extension" }, id.data, action));
      runStatusChanged(run.id, run.status);
      return jsonNoStore({ status: run.status });
    } catch (e) {
      return runErrorResponse(e, { "cache-control": "no-store" });
    }
  };
