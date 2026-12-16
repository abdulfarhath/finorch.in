/**
 * D-startcard1: the chat-start card, server side. Before a browser task's run is made, `placeStart` reads the facts (the
 * "Where tasks run" setting, the user's Chrome, the live browser, credits and each place's hold, a DSC step), asks the pure
 * `decideStart` (packages/shared start-card.ts) and then either posts the card "How should I do this?" and HOLDS the start
 * (nothing is made: no run, no hold) or says its one line and returns the place. The card's press (`where_pick`) takes the
 * held start once and starts it at the chosen place: the run row is made with `runs.where` set, so the meter's hold at start
 * prices that place (the card's numbers come from the same `holdQuote`).
 */
import { and, desc, eq, extensionSessions, gt, isNotNull, isNull, loadVerifiedSkill, skills, uuidv7, type Tx } from "@orchesh/db";
import {
  choiceLabel, cardNote, decideStart, lineText, orderNeedsDsc, START_CARD_TERMS,
  type RunWhere, type StartDecision, type StartFacts,
} from "@orchesh/shared";
import type { TemplateCardValue } from "@/components/templates/parse";
import { appendCard, textCard } from "../orchestrator-chat";
import { creditsOn, holdQuote, settleMissed } from "../credits/meter";
import { balance } from "../credits/ledger";
import { loadPriceBook } from "../credits/estimate";
import { liveMode } from "./live";
import { taskSettingsOf } from "./task-settings";

/** The user's own Chrome counts as connected when its paired extension was seen this lately (it drops itself after 30 idle min, A-28). */
// shortcut: "connected" is a paired device of the user's own seen in the last 30 min, not a live socket check (a Chrome closed a minute ago still counts) — upgrade: ask the extension registry for an open socket of the user
export const EXTENSION_SEEN_MS = 30 * 60_000;

/** A paired extension of the user's own (not a live browser's run-bound device), seen lately. */
export async function extensionConnected(tx: Tx, userId: string, now = new Date()): Promise<boolean> {
  const [d] = await tx.select({ id: extensionSessions.id }).from(extensionSessions)
    .where(and(eq(extensionSessions.userId, userId), eq(extensionSessions.status, "active"), isNull(extensionSessions.runId),
      gt(extensionSessions.lastSeen, new Date(now.getTime() - EXTENSION_SEEN_MS)))).limit(1);
  return !!d;
}

/** A saved skill whose live steps sign with the DSC token (a recipe gate step, or gates.json). A skill that does not verify: false. */
export async function skillNeedsDsc(tx: Tx, subagentId: string): Promise<boolean> {
  const [live] = await tx.select({ id: skills.id }).from(skills)
    .where(and(eq(skills.subagentId, subagentId), eq(skills.status, "approved"), isNotNull(skills.kmsSignature))).orderBy(desc(skills.version)).limit(1);
  if (!live) return false;
  return tx.transaction(async (sp) => {
    const s = await loadVerifiedSkill(sp, live.id);
    return s.recipe.steps.some((x) => x.gate === "DSC") || s.gates.some((g) => g.kind === "DSC");
  }).catch(() => false);
}

/** The facts the decision needs. `subagentId`: the saved skill the run replays (or re-learns / extends); `order`: the order's words. */
export async function startFacts(tx: Tx, userId: string, o: { subagentId?: string | null; order: string }, now = new Date()): Promise<StartFacts> {
  const s = await taskSettingsOf(tx, userId);
  const live = liveMode() !== "off";
  const dsc = orderNeedsDsc(o.order) || (!!o.subagentId && (await skillNeedsDsc(tx, o.subagentId)));
  let credits: StartFacts["credits"] = null;
  if (creditsOn() && live && !dsc) {
    // The same reads as the start's hold (reserveAtStart): a missed settle first, then the balance with this month's grant.
    await settleMissed(tx, userId, now);
    const book = await loadPriceBook(tx);
    const quote = async (where: RunWhere) => {
      const q = await holdQuote(tx, { userId, subagentId: o.subagentId ?? null, where }, now, book);
      return { low: q.est.low, likely: q.est.likely, high: q.est.high, basis: q.est.basis, hold: q.hold };
    };
    credits = { balance: (await balance(tx, userId, now)).total, local: await quote("local"), server: await quote("server") };
  }
  return { defaultWhere: s.defaultWhere, chosen: s.chosen, extension: await extensionConnected(tx, userId, now), live, dsc, credits };
}

/** The card: the question, why one place is first and the balance, one button per place (the first one drawn is `pick`). */
export function placeCard(d: Extract<StartDecision, { kind: "card" }>): TemplateCardValue {
  const note = cardNote(d);
  const order = [d.pick, d.pick === "local" ? "server" : "local"] as const;
  const choices = order.map((w) => d.choices.find((c) => c.where === w)!).filter(Boolean);
  const off = choices.filter((c) => !c.fits).map((c) => c.where);
  return {
    t: "text", v: 1,
    data: {
      markdown: note ? `${START_CARD_TERMS.question}\n\n${note}` : START_CARD_TERMS.question,
      buttons: choices.map((c) => ({ label: choiceLabel(c), action: { type: "where_pick" as const, where: c.where } })),
      where: { pick: d.pick, ...(off.length ? { off } : {}) },
    },
  } as TemplateCardValue;
}

// ── the held start (one per chat) ──────────────────────────────────────────────────────────────────────────────────

// shortcut: the start held by the card lives in server memory for 30 min (lost on a restart: the press then says the choice is closed and the user gives the order again) — upgrade: keep it on the chat (a pending_start jsonb), as held-start.ts would
const HOLD_MS = 30 * 60_000;
type Held = { messageId: string; start: unknown; at: number; plan?: string[] };
const g = globalThis as unknown as { orcheshPlaceHolds?: Map<string, Held> };
const holds = (g.orcheshPlaceHolds ??= new Map());
const key = (userId: string, chatId: string) => `${userId}|${chatId}`;

/** Hold a start for the card `messageId` (a newer card in the same chat replaces it). */
export function holdPlace(userId: string, chatId: string, messageId: string, start: unknown, now = Date.now()): void {
  for (const [k, v] of holds) if (v.at + HOLD_MS < now) holds.delete(k);
  holds.set(key(userId, chatId), { messageId, start, at: now });
}

/** The brain's plan for the task the card holds (its reply's checklist), kept for the run the press starts. */
export function planForHeld(userId: string, chatId: string, plan: readonly string[] | undefined, since: number): void {
  const h = holds.get(key(userId, chatId));
  if (h && h.at >= since && plan?.length) h.plan = plan.slice(0, 8); // only the card this order posted (never an older one)
}

/** Take the start held for the card `messageId`, once (a second press, an older card or a lapsed hold: null). */
export function takePlace(userId: string, chatId: string, messageId: string, now = Date.now()): { start: unknown; plan?: string[] } | null {
  const h = holds.get(key(userId, chatId));
  if (!h || h.messageId !== messageId || h.at + HOLD_MS < now) return null;
  holds.delete(key(userId, chatId));
  return { start: h.start, ...(h.plan ? { plan: h.plan } : {}) };
}

/** Put a taken start back (its start failed: the card stays open for another press). */
export function putBack(userId: string, chatId: string, messageId: string, taken: { start: unknown; plan?: string[] }): void {
  holds.set(key(userId, chatId), { messageId, start: taken.start, at: Date.now(), ...(taken.plan ? { plan: taken.plan } : {}) });
}

/** A card posted at or after `since` (ms) waits in this chat (the start it holds). */
export function placeHeldSince(userId: string, chatId: string, since: number, now = Date.now()): boolean {
  const h = holds.get(key(userId, chatId));
  return !!h && h.at >= since && h.at + HOLD_MS >= now;
}

/** A new chat (or a stop before the start) closes the chat: the start its card holds is dropped; a later press says closed. */
export function dropPlace(userId: string, chatId: string): void {
  holds.delete(key(userId, chatId));
}

/**
 * Where a chat's browser task runs. Asks (posts the card, holds `start`) or tells (one line, or nothing) and returns the place.
 * `start` is what the press needs to start the task again (the caller's own start input).
 */
// shortcut: only a press on the card chooses; words typed while it waits ("use my Chrome") go to the brain as usual and a new order posts a new card — upgrade: read a typed choice as the card's answer in the controller
export async function placeStart(
  tx: Tx, user: { id: string }, chatId: string, o: { subagentId?: string | null; order: string; start: unknown },
): Promise<{ where: RunWhere } | { held: { status: string } }> {
  const d = decideStart(await startFacts(tx, user.id, o));
  if (d.kind === "card") {
    const id = uuidv7();
    await appendCard(tx, user.id, "assistant", placeCard(d), { chatId, id });
    holdPlace(user.id, chatId, id, o.start);
    return { held: { status: START_CARD_TERMS.status } };
  }
  if (d.line) await appendCard(tx, user.id, "assistant", textCard(lineText(d.line, d.where)), { chatId });
  return { where: d.where };
}

