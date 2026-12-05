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
