/**
 * Panel features 5 and 6 (owner spec, 15 Dec 2026): the run's live checklist (progress bar) and the user's turn / take
 * control words. Shared by the server (builds the `progress.plan` it sends) and the extension (draws it). Pure.
 *
 * The checklist is the run's plan (runs.loop_state.plan). An item is done ONLY up to `planDone`, which the engine moves
 * after a tab check passed (the extension's read of the page after the act, checked by the server: CORE2-4 PC-1) or a
 * user step the extension saw finished. The agent's own words (a chat line, `plan_step`) never tick an item.
 * Plain text only: never a value (R2/R3); a `[session.x]` name is dropped from the words.
 */
import { z } from "zod";

/** done = tick; now = spinner; todo = grey circle; you = waiting for the user; fail = red cross with `why`. */
export const zPlanItemState = z.enum(["done", "now", "todo", "you", "fail"]);
export type PlanItemState = z.infer<typeof zPlanItemState>;

export const PLAN_MAX_ITEMS = 12;

export const zPlanItem = z.strictObject({
  text: z.string().trim().min(1).max(120),
  state: zPlanItemState,
  /** A failed item's short reason ("tried 3 times"). Plain words, never page text or a value. */
  why: z.string().trim().min(1).max(60).optional(),
});
export type PlanItem = z.infer<typeof zPlanItem>;

/** `progress.plan`: the whole checklist. `done` counts the ticked items (a prefix: the list ticks from the top). */
export const zPlanProgress = z
  .strictObject({
    items: z.array(zPlanItem).min(1).max(PLAN_MAX_ITEMS),
    done: z.int().min(0).max(PLAN_MAX_ITEMS),
  })
  .refine((p) => p.done <= p.items.length, "done is at most the item count")
  .refine((p) => p.items.every((it, i) => (i < p.done) === (it.state === "done")), "exactly the first `done` items are done");
export type PlanProgress = z.infer<typeof zPlanProgress>;

/** What the run does now, for the item after the ticked ones. */
export type PlanWait =
  | { kind: "working" }
  /** The run waits for the user (a gate, a human step, a choice in the chat, the user has control). */
  | { kind: "you" }
  /** The step failed (the run is stuck on it or ended on it): a short reason. */
  | { kind: "fail"; why: string }
  /** The run is over (done: every item is ticked by the engine; stopped / failed: the rest stays grey). */
  | { kind: "idle" };

const VALUE_NAME = /\[?\b(session|file)\.[a-z0-9_]+\]?/gi;
const clean = (s: string, n: number) => {
  const t = s.replace(VALUE_NAME, " ").replace(/\s+/g, " ").replace(/[\s.:;,]+$/, "").trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};

/**
 * The checklist from the plan and its tick count. `planDone` is the engine's count (tab checks only); a "You …" item
 * right after the ticks shows as the user's while the run is working (their step is next).
 */
export function planProgress(plan: readonly string[] | undefined, planDone: number | undefined, now: PlanWait): PlanProgress | undefined {
  const texts = (plan ?? []).map((t) => clean(t, 120)).filter(Boolean).slice(0, PLAN_MAX_ITEMS);
  if (!texts.length) return undefined;
  const done = Math.max(0, Math.min(Math.trunc(planDone ?? 0), texts.length));
  const items: PlanItem[] = texts.map((text, i) => {
    if (i < done) return { text, state: "done" };
    if (i > done) return { text, state: "todo" };
    if (now.kind === "fail") return { text, state: "fail", why: clean(now.why, 60) || "failed" };
    if (now.kind === "you" || (now.kind === "working" && /^you\b/i.test(text))) return { text, state: "you" };
    return { text, state: now.kind === "idle" ? "todo" : "now" };
  });
  return { items, done };
}

// ── words (side panel and web chat: one place) ─────────────────────────────────────────────────────────────────

export const PROGRESS_TERMS = {
  count: (done: number, total: number) => `${done} of ${total} ${total === 1 ? "step" : "steps"}`,
  /** "Updated 3:04 PM": the time of the last tab check, in the reader's clock. */
  updated: (time: string) => `Updated ${time}`,
  waiting: "Waiting for you",
  marks: { done: "done", now: "working on it", todo: "not started", you: "waiting for you", fail: "failed" } satisfies Record<PlanItemState, string>,
} as const;

/** The step a "Your turn" card names, by the kind of hold. Plain words; FINORCH never does these steps itself. */
const TURN_STEP: Record<string, string> = {
  CAPTCHA: "Type the captcha",
  OTP: "Enter the OTP",
  AADHAAR: "Enter the Aadhaar OTP",
  AADHAAR_OTP: "Enter the Aadhaar OTP",
  LOGIN: "Sign in",
  PASSWORD: "Type your password",
  DSC: "Sign with your DSC",
  EVC: "Verify with EVC",
  PAYMENT: "Pay",
  SUBMIT: "Submit",
  BOT: "Pass the bot check",
  GSK: "Finish the GSK visit step",
  GSK_VISIT: "Finish the GSK visit step",
};

export const TAKE_CONTROL_TERMS = {
  yourTurn: (step: string) => `Your turn: ${clean(step, 60) || "this step"}`,
  takeControl: "Take control",
  handBack: "Hand back",
  youHaveControl: "You have control. FINORCH makes no clicks or typing in this tab.",
  handedBack: "Handed back. FINORCH reads the tab again before its next step.",
  declined: "You said not now",
} as const;

/**
 * The step name of a user's turn: a gate kind (CAPTCHA, OTP, LOGIN, DSC, EVC, PAYMENT...), a bot check, a declined
 * approval (`declined`: the step the user turned down is now theirs), or a stuck step's own intent.
 */
export function turnStep(o: { kind?: string | null; intent?: string | null; declined?: boolean }): string {
  const k = (o.kind ?? "").toUpperCase();
  if (o.declined) return k === "SUBMIT" ? "Submit it yourself" : TURN_STEP[k] ?? "Do this step yourself";
  if (TURN_STEP[k]) return TURN_STEP[k]!;
  return clean(o.intent ?? "", 60) || "Do this step";
}
