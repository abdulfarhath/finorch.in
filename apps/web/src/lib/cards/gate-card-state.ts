/**
 * Panel spec 3 + 4: the approval and draft cards change IN PLACE (the chat re-reads them): after the press ("Pressing it now…"),
 * once the page shows it done ("Submitted", "Sent to X"), on "Not now", when the page changed (a new card follows) and when a send
 * failed (the draft is kept). A card that is no longer open loses its buttons, so nothing old can be pressed.
 *
 * Runs inside the caller's tx (RLS: the caller's own chat rows only). The markdown a card keeps (the brain's one line of it, brain/
 * context.ts cardLine) never names the draft's values.
 */
import { and, chatOfRun, desc, eq, messages, sql, type Tx } from "@orchesh/db";
import type { ApprovalPart, DraftPart, GateCardState } from "../../components/templates/gate-card-schemas";
import { parseTemplate } from "../../components/templates/parse";
import { isUserStepKind, stateLine, userStepButtons } from "../engine/gate-cards";

/** A card that still waits or acts (a user-step card that was handed back waits for the page check). */
const LIVE: readonly GateCardState[] = ["open", "pressed", "handed"];

type Row = { id: string; card: Record<string, unknown> & { data?: Record<string, unknown> } };
type Part = { approval?: ApprovalPart; draft?: DraftPart };
/** A draft's words as the user edited them on the card (the card keeps showing exactly what is sent). */
type Words = { body: string; subject?: string };

/** The run's approval / draft cards (newest first). */
async function gateCards(tx: Tx, runId: string): Promise<Row[]> {
  const chatId = await chatOfRun(tx, runId);
  if (!chatId) return [];
  const rows = await tx.select({ id: messages.id, card: messages.card }).from(messages)
    .where(and(
      eq(messages.chatId, chatId),
      eq(messages.role, "assistant"),
      sql`${messages.card}->>'t' = 'text' and (${messages.card}->'data'->'approval'->>'runId' = ${runId} or ${messages.card}->'data'->'draft'->>'runId' = ${runId})`,
    ))
    .orderBy(desc(messages.createdAt)).limit(40);
  return rows as Row[];
}

const partOf = (r: Row): Part => (r.card.data ?? {}) as Part;
const gateOf = (p: Part) => p.approval?.gateId ?? p.draft?.gateId;
const stateOf = (p: Part) => p.approval?.state ?? p.draft?.state;

/** The newest card of this gate (approval or draft) and its message id. */
export async function gateCardOf(tx: Tx, runId: string, gateId: string): Promise<(Part & { messageId: string }) | undefined> {
  const r = (await gateCards(tx, runId)).find((x) => gateOf(partOf(x)) === gateId);
  return r ? { ...partOf(r), messageId: r.id } : undefined;
}

/** Writes one card's new state (and its value-free markdown line); no buttons unless it is open. */
async function write(tx: Tx, r: Row, state: GateCardState, note?: string, words?: Words): Promise<void> {
  const data = { ...(r.card.data ?? {}) } as Record<string, unknown> & Part;
  if (data.approval) data.approval = { ...data.approval, state };
  if (data.draft) data.draft = { ...data.draft, ...(words ?? {}), state, ...(note ? { note: note.slice(0, 200) } : {}) };
  // A PAYMENT / DSC / EVC card keeps the buttons of its state (pressed: [Hand back]); every other card: buttons only while open.
  const own = data.approval && isUserStepKind(data.approval.kind) ? userStepButtons(data.approval, state) : undefined;
  if (own) data.buttons = own;
  else if (state !== "open") delete data.buttons;
  // The brain's line: the approval's own words; a draft's line without its To (a value).
  data.markdown = state === "open" ? String(data.markdown ?? "") : data.draft ? blindLine(state) : stateLine({ ...(data.approval ? { approval: data.approval } : {}) }, state, note);
  const checked = parseTemplate({ t: r.card.t, v: r.card.v, data });
  if (!checked.ok) return; // never a broken card: the old one stays
  await tx.update(messages).set({ card: { ...r.card, data: checked.card.data } }).where(eq(messages.id, r.id));
}

/** A draft card's markdown per state: no recipient, no words of the message (cardLine reads it). */
function blindLine(state: GateCardState): string {
  switch (state) {
    case "pressed": return "Sending the message…";
    case "handed": return "Checking the page…";
    case "done": return "Sent the message.";
    case "declined": return "Not now. Nothing was sent.";
    case "cancelled": return "The page changed. A new card is below.";
    case "failed": return "Not sent. The draft is kept.";
    default: return "Send this message?";
  }
}

/** One gate's card to `state` (only while it is in one of `from`). True when a card changed. */
export async function setGateCard(tx: Tx, runId: string, gateId: string, state: GateCardState, o: { from?: readonly GateCardState[]; note?: string; words?: Words } = {}): Promise<boolean> {
  const from = o.from ?? LIVE;
  const r = (await gateCards(tx, runId)).find((x) => gateOf(partOf(x)) === gateId);
  const now = r ? stateOf(partOf(r)) : undefined;
  if (!r || !now || !from.includes(now)) return false;
  await write(tx, r, state, o.note, o.words);
  return true;
}

/** Every card of the run that is still `from` goes to `state` (a new card for a changed page; the run's send done or failed). */
export async function settleGateCards(tx: Tx, runId: string, state: GateCardState, o: { from?: readonly GateCardState[]; note?: string; except?: string } = {}): Promise<number> {
  const from = o.from ?? LIVE;
  let n = 0;
  for (const r of await gateCards(tx, runId)) {
    const p = partOf(r);
    const now = stateOf(p);
    if (!now || !from.includes(now) || (o.except && gateOf(p) === o.except)) continue;
    await write(tx, r, state, o.note);
    n++;
  }
  return n;
}

/** True when this gate has a card that is still open or pressed (its words are said by the card, not by a second line). */
export async function gateCardOpen(tx: Tx, runId: string, gateId: string): Promise<boolean> {
  const c = await gateCardOf(tx, runId, gateId);
  const st = c?.approval?.state ?? c?.draft?.state;
  return !!st && LIVE.includes(st);
}
