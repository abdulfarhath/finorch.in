import { OTHER_CHAT_BUSY } from "../../../lib/other-chat";

/**
 * M4 W1 (owner, 6 Dec 2026: "like WhatsApp"): consecutive messages from the same side form one group.
 * Inside a group the bubbles sit 4px apart; between groups 12px (screens.css `.msg-group`).
 */
export type Side = "you" | "agent";

export type MessageGroup<M> = { side: Side; key: string; items: M[] };

/** Groups a thread in order: a new group starts each time the side changes. The key is the first message id. */
export function groupBySide<M extends { id: string; role: "user" | "assistant" }>(list: readonly M[]): MessageGroup<M>[] {
  const out: MessageGroup<M>[] = [];
  for (const m of list) {
    const side: Side = m.role === "user" ? "you" : "agent";
    const last = out[out.length - 1];
    if (last && last.side === side) last.items.push(m);
    else out.push({ side, key: m.id, items: [m] });
  }
  return out;
}

/**
 * M8 F5 (owner, 6 Dec 2026: each hint posted a new your-turn card): a run's newer your_turn card replaces its earlier
 * ones, so the chat shows one hand-off per run, the newest. Other cards (the hint, the reply) stay as they are.
 */
export function latestTurnsOnly<M extends { id: string; card: { t: string; data: unknown } }>(list: readonly M[]): M[] {
  const runOf = (m: M) => (m.card.t === "your_turn" ? (m.card.data as { runId?: unknown } | null)?.runId : undefined);
  const newest = new Map<string, string>();
  for (const m of list) {
    const r = runOf(m);
    if (typeof r === "string") newest.set(r, m.id);
  }
  return list.filter((m) => {
    const r = runOf(m);
    return typeof r !== "string" || newest.get(r) === m.id;
  });
}

/** How a used card shows: "done" = a your_turn card the run has passed; "past" = an other-chat card that was used. */
export type Quiet = "done" | "past" | "resumed";

type CardMsg = { id: string; role: "user" | "assistant"; card: { t: string; data: unknown } };

/** Statuses in which a run still waits on its your_turn card (the user acts, or paused it). */
const STILL_WAITING = new Set(["waiting_human", "paused"]);
const ENDED = new Set(["done", "failed", "stopped"]);

const topRunId = (m: CardMsg) => {
  const r = (m.card.data as { runId?: unknown } | null)?.runId;
  return typeof r === "string" ? r : undefined;
};
const otherRunId = (m: CardMsg) => {
  if (m.card.t !== "text") return undefined;
  const r = (m.card.data as { otherChat?: { runId?: unknown } } | null)?.otherChat?.runId;
  return typeof r === "string" ? r : undefined;
};

/** The runs whose status `quietCards` needs: the your_turn cards' runs and the other-chat cards' runs. */
export function cardRunIds(list: readonly CardMsg[]): string[] {
  const ids = new Set<string>();
  for (const m of list) {
    const r = m.card.t === "your_turn" || m.card.t === "error" ? topRunId(m) : otherRunId(m);
    if (r) ids.add(r);
  }
  return [...ids];
}

/**
 * M9 H4 (owner, 6 Dec 2026: a used card kept its buttons): cards whose buttons no longer do anything show one quiet
 * line instead. A your_turn card is passed when its run no longer waits (`runStatus` is not waiting_human / paused) or
 * the run posted a later card of its own (a card whose `data.runId` is that run). A no-change question (`doneAsk`)
 * does not count: the run still waits on the same step. The other-chat card is used when anything came after it in the
 * chat, or when the other run ended. An unknown status keeps the buttons. Pure; the page reads the statuses (RLS).
 */
export function quietCards(list: readonly CardMsg[], runStatus: Readonly<Record<string, string>>): Map<string, Quiet> {
  const out = new Map<string, Quiet>();
  list.forEach((m, i) => {
    if (m.card.t === "your_turn") {
      const r = topRunId(m);
      if (!r) return;
      const st = runStatus[r];
      const moved = st !== undefined && !STILL_WAITING.has(st);
      const later = list.slice(i + 1).some((n) => n.role === "assistant" && topRunId(n) === r);
      if (moved || later) out.set(m.id, "done");
      return;
    }
    if (m.card.t === "error") {
      // 6 Dec design check: a "paused" error card of a run that went on (not paused now, not ended) or posted a later
      // card: its [resume] does nothing any more. An ended run keeps the card (it says why the run stopped).
      const r = topRunId(m);
      if (!r) return;
      const st = runStatus[r];
      if (st === undefined || ENDED.has(st)) return;
      const later = list.slice(i + 1).some((n) => n.role === "assistant" && topRunId(n) === r);
      if (st !== "paused" || later) out.set(m.id, "resumed");
      return;
    }
    const o = otherRunId(m);
    if (!o) return;
    const st = runStatus[o];
    if (i < list.length - 1 || (st !== undefined && ENDED.has(st))) out.set(m.id, "past");
  });
  return out;
}


/** The one line a quiet card shows: "done ✓", or the other-chat words in the past tense. Names only, never a value. */
export function quietLine(m: CardMsg, q: Quiet): string {
  if (q === "done") return "done ✓";
  if (q === "resumed") return "Paused for a moment, then went on.";
  const md = (m.card.data as { markdown?: unknown } | null)?.markdown;
  return typeof md === "string" && md.startsWith(OTHER_CHAT_BUSY) ? `Your other chat was busy: ${md.slice(OTHER_CHAT_BUSY.length)}` : "Your other chat was busy.";
}
