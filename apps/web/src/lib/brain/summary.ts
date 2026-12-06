/**
 * M12 J9 (a) (FIX_DECISIONS_TAKEN D-cc6): the chat's rolling summary for the brain. The brain reads the last
 * BRAIN_TURNS turns word for word; once SUMMARY_EVERY more turns are older than that, ONE small call (purpose
 * `summary`, prompts/system/chat-summary.md) folds them into a short summary kept with the chat state
 * (chat_task_state.brain_summary, the mark in brain_summary_turns). Value-blind both ways: the old turns pass the
 * same scrub as <chat> (`turnLine`), and the answer is scrubbed again (`scrubSummary`) before it is stored; the brain
 * scrubs it once more when it reads it. The DB / model side is summary-later.ts; this file is pure (tested with fakes).
 */
import type { CodeTool } from "@orchesh/ai-proxy";
import { z } from "zod";
import { blind, BRAIN_TURNS, HIDDEN_SECRET, HIDDEN_VALUE, turnLine, type BrainTurn, type IsValue } from "./context";

/** New old turns that start one summary call. */
export const SUMMARY_EVERY = 8;
/** Max old turns one call reads (a long backlog: the newest of them). */
export const SUMMARY_LINES_MAX = 40;
export const SUMMARY_MAX = 600;

/**
 * The old turns to fold in now, by position from the chat's first message (`from` inclusive, `to` exclusive), or null.
 * `total` = messages in the chat; `upto` = old turns already in the summary.
 */
export function summaryDue(total: number, upto: number): { from: number; to: number } | null {
  const older = total - BRAIN_TURNS;
  if (older - upto < SUMMARY_EVERY) return null;
  return { from: Math.max(upto, older - SUMMARY_LINES_MAX), to: older };
}

/** The prompt's slots: the summary so far and the old turns, both value-blind. */
export function summaryVars(prev: string | null, turns: readonly BrainTurn[], isValue?: IsValue): Record<string, string> {
  return {
    summary: prev ? scrubSummary(prev, isValue) || "(none)" : "(none)",
    chat: turns.map((t) => turnLine(t, isValue)).filter(Boolean).join("\n") || "(none)",
  };
}

/** A summary text made safe: each sentence passes `blind`; a hidden one is dropped. Capped. */
export function scrubSummary(text: string, isValue?: IsValue): string {
  const out = text.split(/(?<=[.!?])\s+|\n+/).map((s) => blind(s, isValue, SUMMARY_MAX))
    .filter((s) => s && s !== HIDDEN_SECRET && s !== HIDDEN_VALUE);
  return out.join(" ").slice(0, SUMMARY_MAX).trim();
}

export const summaryTool: CodeTool = {
  name: "chat_summary",
  description: "The new short summary of the older part of the chat.",
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["summary"],
    properties: { summary: { type: "string", minLength: 1, maxLength: SUMMARY_MAX, description: "2-6 short plain sentences." } },
  },
};
export const zSummaryOut = z.object({ summary: z.string().trim().min(1).max(SUMMARY_MAX) });

export interface SummarySteps {
  /** Short tx: the chat's message count, the mark, the summary so far, and a reader for old turns. null: no chat task. */
  read(): Promise<{ total: number; upto: number; prev: string | null; isValue?: IsValue; turns(from: number, to: number): Promise<BrainTurn[]> } | null>;
  /** The model (its own tx). Throws on an AI error. */
  think(vars: Record<string, string>): Promise<string>;
  /** Short tx: store the scrubbed summary and the new mark. */
  save(summary: string, upto: number): Promise<void>;
}

/** One summary pass: true when a new summary was stored. Not due: no call. An error: nothing stored (thrown). */
export async function summarizeChat(s: SummarySteps): Promise<boolean> {
  const r = await s.read();
  if (!r) return false;
  const due = summaryDue(r.total, r.upto);
  if (!due) return false;
  const vars = summaryVars(r.prev, await r.turns(due.from, due.to), r.isValue);
  const text = scrubSummary(await s.think(vars), r.isValue);
  if (!text) return false;
  await s.save(text, due.to);
  return true;
}
