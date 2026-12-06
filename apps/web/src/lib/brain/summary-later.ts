/**
 * M12 J9 (a): the real steps of the rolling summary (summary.ts), fire and forget after a chat message. Like the
 * brain's events (events.ts): read in one short RLS tx, the model in its own tx (purpose `summary`, MODEL_SMALL by the
 * prompt's class; no run id, so a run's cap is not spent), the result in a second short tx. Never throws.
 */
import { AiError, call } from "@orchesh/ai-proxy";
import { asc, chatTaskStateOf, eq, messages, putBrainSummary, sql, withUser, type Tx } from "@orchesh/db";
import { zAiPurpose } from "@orchesh/shared";
import { appDb } from "../db";
import { later } from "../later";
import { valueCheck } from "../memory/server";
import { brainOn } from "./brain";
import { cardLine, type BrainTurn } from "./context";
import { summarizeChat, summaryTool, zSummaryOut, type SummarySteps } from "./summary";

function realSteps(userId: string, chatId: string): SummarySteps {
  const db = <T>(fn: (tx: Tx) => Promise<T>) => withUser(appDb(), userId, fn);
  return {
    read: () => db(async (tx) => {
      const task = await chatTaskStateOf(tx, chatId);
      if (!task) return null; // a chat with no task row yet has nowhere to keep a summary
      const [n] = await tx.select({ n: sql<number>`count(*)::int` }).from(messages).where(eq(messages.chatId, chatId));
      const isValue = await valueCheck(tx);
      return {
        total: n?.n ?? 0, upto: task.brainSummaryTurns, prev: task.brainSummary, isValue,
        // Read later in its own short tx (only when due).
        turns: (from, to) => db(async (t2) => {
          const rows = await t2.select({ role: messages.role, card: messages.card }).from(messages).where(eq(messages.chatId, chatId))
            .orderBy(asc(messages.createdAt), asc(messages.id)).offset(from).limit(Math.max(0, to - from));
          return rows.map((m): BrainTurn => {
            const c = (m.card ?? {}) as { t?: unknown; data?: { markdown?: unknown } };
            if (m.role === "user") return { role: "user", text: c.t === "text" && typeof c.data?.markdown === "string" ? c.data.markdown : cardLine(c, isValue) };
            return { role: "assistant", text: cardLine(c, isValue) };
          });
        }),
      };
    }),
    think: async (vars) => {
      const r = await db(async (tx) => {
        try {
          const { output } = await call({ purpose: zAiPurpose.enum.summary, prompt: "chat-summary", vars, schema: zSummaryOut, tool: summaryTool }, { tx, userId });
          return { ok: output.summary };
        } catch (e) {
          if (e instanceof AiError) return { err: e }; // commit the failed request's ai_usage row
          throw e;
        }
      });
      if ("err" in r) throw r.err;
      return r.ok;
    },
    save: (summary, upto) => db((tx) => putBrainSummary(tx, chatId, summary, upto)),
  };
}

// One pass per chat at a time (two quick messages must not make two calls).
// shortcut: the guard is per process — upgrade: a row lock on chat_task_state (for update skip locked) around the read
const g = globalThis as unknown as { orcheshSummaryBusy?: Set<string> };
const busy = (g.orcheshSummaryBusy ??= new Set());

/** After a chat message (the caller's tx commits first: a short delay). Logs ids only on an error. */
export function brainSummaryLater(userId: string, chatId: string): void {
  if (!brainOn() || busy.has(chatId)) return;
  busy.add(chatId);
  later("chat summary", () => summarizeChat(realSteps(userId, chatId))
    .catch((e: unknown) => console.error(`brain: summary for chat ${chatId} failed: ${e instanceof Error ? e.name : typeof e}`))
    .finally(() => busy.delete(chatId)), 500);
}
