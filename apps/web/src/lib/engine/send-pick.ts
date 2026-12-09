/**
 * Part A of docs/plans/speed-and-send.md (send-word): the owner's words name the Send control.
 *
 * The run is at its final Send / Submit and code found no control to attach (an icon-only arrow in a page the structure rule
 * cannot read). The AI sees the same value-blind page table as the explorer (labels, roles, states; R2, R3) and the owner's
 * words, and names ONE element id. It never types or clicks. Code then checks the id: a real, enabled button or link, next to the
 * filled box the run typed in, and not a control the gate rules give another kind (payment, OTP, login, signing: those stay the
 * owner's, always). Only an element that passes is returned; the caller attaches it to the gate.
 */
import { AiError, call, explorerTable, maskPii } from "@orchesh/ai-proxy";
import { type Tx } from "@orchesh/db";
import { zAiPurpose } from "@orchesh/shared";
import { scanGates, sendControlOk, type SnapEl, type Snapshot } from "@orchesh/snapshot";
import { z } from "zod";
import { modelOpt } from "../ai/models";
import { runTokenCap, sessionValueTags } from "./explorer";

/** The tool answer: one element id, or why none fits. */
export const zPickControl = z.looseObject({ target_id: z.number().int().min(0).optional(), none_reason: z.string().max(200).optional() });

export interface PickCtx { userId: string; runId: string; sessionId: string }

/**
 * The control `words` name on `snap`, checked by code; undefined when the AI names none, names one code refuses, or fails.
 * `words`: the owner's message or, in free mode, the order itself. Masked before it leaves (a value in it never reaches the AI).
 */
export async function pickSendControl(tx: Tx, c: PickCtx, snap: Snapshot, words: string): Promise<SnapEl | undefined> {
  const scan = scanGates(snap);
  const tags = await sessionValueTags(tx, c.runId);
  const table = explorerTable(snap, tags, undefined, undefined, true);
  try {
    const { output } = await call(
      { purpose: zAiPurpose.enum.explore, prompt: "pick-control", vars: { words: maskPii(words.slice(0, 300), () => "[removed]"), snapshot: table.text }, schema: zPickControl, ...modelOpt("label") },
      { tx, userId: c.userId, runId: c.runId, sessionId: c.sessionId, runTokenCap: await runTokenCap(tx, c.userId) },
    );
    if (output.target_id === undefined) return undefined;
    const el = snap.els.find((e) => e.id === output.target_id);
    return sendControlOk(snap, el, scan) ? el : undefined;
  } catch (e) {
    if (e instanceof AiError) return undefined; // no key, a cap, a bad answer: the owner presses it in the tab
    throw e;
  }
}
