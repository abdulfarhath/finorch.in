import { OTHER_CHAT_TERMS } from "@orchesh/shared";

const OTHER_CHAT_BUSY = OTHER_CHAT_TERMS.busy;

/**
 * M4 W1 (owner, 6 Dec 2026: look like a well-known chat app): consecutive messages from the same side form one group.
 * Inside a group the bubbles sit 4px apart; between groups 12px (screens.css `.msg-group`).
 */
export type Side = "you" | "agent";

type MessageGroup<M> = { side: Side; key: string; items: M[] };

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
type Quiet = "done" | "past" | "resumed" | "saved" | "closed" | "answered";

type CardMsg = { id: string; role: "user" | "assistant"; card: { t: string; data: unknown } };

/** Statuses in which a run still waits on its your_turn card (the user acts, or paused it). */
const STILL_WAITING = new Set(["waiting_human", "paused"]);
const ENDED = new Set(["done", "failed", "stopped"]);

const topRunId = (m: CardMsg) => {
  const r = (m.card.data as { runId?: unknown } | null)?.runId;
  return typeof r === "string" ? r : undefined;
};
/** M12 J8: an ask_choice card (a text card whose buttons are all `say` options). */
const isChoice = (m: CardMsg) => {
  const d = m.card.t === "text" ? (m.card.data as { buttons?: { action?: { type?: unknown } }[]; where?: { picked?: unknown } } | null) : null;
  const b = d?.buttons;
  // D-startcard1: the chat-start card is a choice too while it is open (picked, it shows its own one line).
  return Array.isArray(b) && b.length > 0 && (b.every((x) => x.action?.type === "say") || (!d?.where?.picked && b.every((x) => x.action?.type === "where_pick")));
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
    const r = m.card.t === "your_turn" || m.card.t === "error" || m.card.t === "missing_data" ? topRunId(m) : otherRunId(m);
    if (r) ids.add(r);
  }
  return [...ids];
}

/**
 * M9 H4 (owner, 6 Dec 2026: a used card kept its buttons): cards whose buttons no longer do anything show one quiet
 * line instead. A your_turn card is passed when its run no longer waits (`runStatus` is not waiting_human / paused) or
 * the run posted a later card of its own (a card whose `data.runId` is that run). A no-change question (`doneAsk`)
 * does not count: the run still waits on the same step. The other-chat card is used when anything came after it in the
 * chat, or when the other run ended. M10 I4: a missing_data card is "saved" when its run went on or posted a later
 * card, "closed" when the run ended. An unknown status keeps the buttons. Pure; the page reads the statuses (RLS).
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
    if (m.card.t === "missing_data") {
      // M10 I4: a value ask the run no longer waits on (it went on, asked again, or ended) shows one quiet line, no input.
      const r = topRunId(m);
      if (!r) return;
      const st = runStatus[r];
      const later = list.slice(i + 1).some((n) => n.role === "assistant" && topRunId(n) === r);
      if (later || (st !== undefined && !STILL_WAITING.has(st) && !ENDED.has(st))) out.set(m.id, "saved");
      else if (st !== undefined && ENDED.has(st)) out.set(m.id, "closed");
      return;
    }
    if (isChoice(m)) {
      // M12 J8: once the user answered (tapped an option or typed), the options go: the question stays as one line.
      if (list.slice(i + 1).some((n) => n.role === "user")) out.set(m.id, "answered");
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
  if (q === "saved") return "saved ✓";
  if (q === "closed") return "not needed any more";
  if (q === "answered") {
    const md = (m.card.data as { markdown?: unknown } | null)?.markdown;
    return typeof md === "string" ? md.split("\n\n")[0]!.slice(0, 200) : "answered";
  }
  const md = (m.card.data as { markdown?: unknown } | null)?.markdown;
  return typeof md === "string" && md.startsWith(OTHER_CHAT_BUSY) ? `Your other chat was busy: ${md.slice(OTHER_CHAT_BUSY.length)}` : "Your other chat was busy.";
}

/** Text card fields that carry buttons (other chat, page load, done ask, known subagent, a rule to keep, brain buttons). */
const hasTextButtons = (d: Record<string, unknown>) =>
  !!(d.otherChat || d.pageLoad || d.doneAsk || d.known || d.extend || (d.extendResult && !(d.extendResult as { decided?: unknown }).decided))
  || (d.memory as { ask?: unknown } | undefined)?.ask === "keep"
  || (Array.isArray(d.buttons) && d.buttons.length > 0);

/** Cards that always ask the user for something. */
const ASKS = new Set(["your_turn", "field_review", "missing_data", "error", "rule_confirm"]);

/**
 * M10 I7 (owner: "like Claude Code", TASTE "one main button"): a card that may show a primary button. The run card
 * never does (its stop / pause are text buttons); a result only when it carries the [Save] of a learning run.
 */
export function actionable(card: { t: string; data: unknown }): boolean {
  const d = (card.data ?? {}) as Record<string, unknown>;
  if (ASKS.has(card.t)) return true;
  // M12 J11: a learning run's result after [Save] ("Saved as …") has no button left.
  if (card.t === "result") return !!d.save && !(d.facts as { savedAs?: unknown } | undefined)?.savedAs;
  if (card.t === "text") return hasTextButtons(d);
  return false;
}

/**
 * I7: the one card of the thread whose primary button stays primary: the newest actionable assistant card that is
 * not quiet. Older actionable cards keep their buttons, drawn as secondary. null = no such card.
 */
export function newestActionable(list: readonly CardMsg[], quiet: ReadonlyMap<string, Quiet>): string | null {
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i]!;
    if (m.role === "assistant" && !quiet.has(m.id) && actionable(m.card)) return m.id;
  }
  return null;
}

/** Run statuses whose live line shows the waiting (amber) dot: the run needs the user (or waits in the queue). */
export const WAITING_LINE: ReadonlySet<string> = new Set(["waiting_human", "paused", "ready_to_submit", "needs_repair", "queued"]);

/** Statuses where the run waits for the user (not "queued": that waits for the extension). */
const NEEDS_YOU: ReadonlySet<string> = new Set(["waiting_human", "paused", "ready_to_submit", "needs_repair"]);

/**
 * D-rev18: the one live line the chat shows. The newest line of a run that waits for the user wins, so a newer
 * streaming run never hides a run that needs you; else the newest line; none: null.
 */
export function shownLiveLine<L extends { status: string }>(lines: readonly L[]): L | null {
  return lines.findLast((l) => NEEDS_YOU.has(l.status)) ?? lines.at(-1) ?? null;
}
