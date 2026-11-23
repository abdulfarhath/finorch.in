/**
 * The engine's ONE way to put a card in the commander chat: `{t, v, data}` checked with the template catalog
 * (`parseTemplate`, React-free), stored as one `messages` row in the run's session chat, role "assistant", with
 * `{by: "code", tok: 0, enriched_at}` beside the envelope: the storage format of `appendCard` in
 * lib/orchestrator-chat.ts (commander branch worktree-agent-a44557fd13981e987). Live cards (run_progress,
 * your_turn) get their facts when the thread is read.
 *
 * shortcut: copy of appendCard without the enricher (lib/cards/enrich.ts is on the commander branch) — upgrade:
 * after merge call `appendCard(tx, userId, "assistant", card, { by: "code", chatId })` from ../orchestrator-chat.
 *
 * Cards hold names, labels, intents and ids only; never a value (R2).
 */
import { chats, desc, eq, getWorkSession, messages, sql, workSessions, type Tx } from "@orchesh/db";
import { parseTemplate, type TemplateCardValue } from "@/components/templates/parse";

/** The work session's chat (linked on first use), like orchestrator-chat.ts chatOf. */
async function chatOfSession(tx: Tx, userId: string, sessionId: string): Promise<string> {
  const s = await getWorkSession(tx, sessionId);
  if (s.chatId) return s.chatId;
  const [latest] = await tx.select({ id: chats.id }).from(chats).orderBy(desc(chats.createdAt)).limit(1);
  const id = latest?.id ?? (await tx.insert(chats).values({ userId, title: s.title }).returning({ id: chats.id }))[0]!.id;
  await tx.update(workSessions).set({ chatId: id }).where(eq(workSessions.id, s.id));
  return id;
}

/** Validates and stores one code-made card in the session's chat. An invalid card is a server bug: it throws. */
export async function appendRunCard(tx: Tx, userId: string, sessionId: string, card: TemplateCardValue): Promise<void> {
  const r = parseTemplate(card);
  if (!r.ok) throw new Error(`appendRunCard: invalid ${card.t} card: ${r.error.slice(0, 200)}`);
  const chatId = await chatOfSession(tx, userId, sessionId);
  await tx.insert(messages).values({
    userId, chatId, role: "assistant", createdAt: sql`clock_timestamp()`,
    card: { ...r.card, by: "code", tok: 0, enriched_at: new Date().toISOString() },
  });
}

/** Plain error card for a run: which step failed, in plain words (CARRY_OVER §3). */
export const errorCard = (runId: string, message: string, code: "PAGE_CHANGED" | "PORTAL_DOWN" | "RULE_STOP" | "KEY_FAILED" | "LIMIT_REACHED" | "TIMEOUT" | "UNKNOWN" = "UNKNOWN", canRetry = false): TemplateCardValue =>
  ({ t: "error", v: 1, data: { code, message: message.slice(0, 200), runId, canRetry } });
