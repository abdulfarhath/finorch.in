/**
 * M12 J2 (DECISIONS_LOG D-cc3): main's live checklist (cf09ca3: reply `steps` -> runs.loop_state.plan, ticked
 * up to `planDone` from the explorer's `plan_step`, all ticked when the run is done) covers J2. What it lacked: a step
 * the USER does (a gate such as login / captcha / "You press Send", or a stuck step they did) never ticked an item,
 * because only the AI's acts carry `plan_step`. `planDoneAfter` closes that gap with plain word matching (no AI call):
 * the open item whose words best match the saved step's intent is ticked with every item before it; no match ticks
 * the next open item only when it is the user's ("You …"). Pure: no DB, tested with the root `tsx --test`.
 */

/** Small words that say nothing about which item a step belongs to. */
const STOP = new Set([
  "the", "and", "for", "with", "into", "from", "then", "this", "that", "your", "you", "its", "box", "button", "field",
  "page", "step", "tab", "site", "now", "all", "any", "one", "new", "out", "off", "via", "per", "are", "was", "has",
]);

/** Words of a text: letters / digits, 3+ characters, no stop word; `[session.x]` tags removed (they are names). */
const words = (s: string) => new Set(
  s.replace(/\[session\.[a-z0-9_]+\]/gi, " ").toLowerCase().replace(/\b(?:log|sign)[\s-]?in\b/g, "login").replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ")
    .filter((w) => w.length >= 3 && !STOP.has(w)),
);

/** Shared words; "search" and "searching" count as one (prefix of 4+ letters). */
const score = (item: string, step: ReadonlySet<string>) => {
  let n = 0;
  for (const w of words(item)) if ([...step].some((s) => s === w || (Math.min(s.length, w.length) >= 4 && (s.startsWith(w) || w.startsWith(s))))) n++;
  return n;
};

const usersItem = (t: string | undefined) => /^you\b/i.test(t ?? "");

/**
 * The new `planDone` (items done, counted from the top: the checklist ticks a prefix) after a gate or user step with
 * `intent` was saved. Best word match among the open items (ties: the earlier one); else the next item if it is the
 * user's. Never goes down, never past the list.
 */
export function planDoneAfter(plan: readonly string[], planDone: number, intent: string, o: { aiStep?: boolean } = {}): number {
  const done = Math.max(0, Math.min(planDone, plan.length));
  const step = words(intent);
  let best = -1;
  let bestScore = 0;
  for (let i = done; i < plan.length; i++) {
    const s = score(plan[i]!, step);
    if (s > bestScore) { best = i; bestScore = s; }
  }
  if (best >= 0) return best + 1;
  // CORE2-4: an AI step whose postcondition passed ticks only the item its words match, never the user's next item.
  if (o.aiStep) return done;
  return done < plan.length && usersItem(plan[done]) ? done + 1 : done;
}

const KIND_WORD: Record<string, string> = { open_url: "open", search: "search", open_item: "open", type: "type", select: "choose", send: "send", submit: "submit", play: "play" };

/**
 * CORE2-4 (PC-1): the checklist after a learning act whose checks passed: by its words, else by its postcondition
 * kind's word; never the user's next item. Review fix: a CLICK with no postcondition (no row of a value, no value
 * label) proves only that the page reacted, not what the model's words say ("open the chat" on a "New chat" button),
 * so it ticks nothing by itself; a later checked step ticks the items before it.
 */
export function planDoneAfterAct(plan: readonly string[], done: number, act: { op: string; intent: string; kind?: string }): number {
  if (act.op === "CLICK" && !act.kind) return Math.max(0, Math.min(done, plan.length));
  const n = planDoneAfter(plan, done, act.intent, { aiStep: true });
  return n === done && act.kind && KIND_WORD[act.kind] ? planDoneAfter(plan, done, KIND_WORD[act.kind]!, { aiStep: true }) : n;
}
