/**
 * M10 I1: the brain's input, built by code from words only (FIX_DECISIONS_TAKEN D-brain1). Pure: no DB, no AI, so
 * the root `tsx --test` runs it. The DB loader that fills `BrainFacts` is lib/brain/load.ts.
 *
 * PRIVACY (R2, R3): every text that goes into the prompt passes `blind` (PII shapes, digit runs, secret-looking
 * words, a stored session value -> hidden). Values the user typed in plain chat are swapped for their NAME
 * (`typedValues`, I4) before anything else sees the message. The prompt holds names, labels and step intents only.
 */
import { findPii, maskPii, scanPii } from "@orchesh/ai-proxy";
import { hintHasSecret, hintHasValue } from "../engine/hints";

export type IsValue = (words: string) => boolean;

/** One line of the chat so far: the user's words or the assistant's line (a card in one line). */
export type BrainTurn = { role: "user" | "assistant"; text: string };

/** What a waiting run waits for: names and labels only. */
export type BrainWait =
  | { kind: "gate"; gate: string }
  | { kind: "value"; items: { name: string; label: string }[] }
  | { kind: "stuck"; intent: string }
  | { kind: "review" }
  | { kind: "away"; host: string }
  | { kind: "rule"; host: string };

export type BrainRun = {
  status: string;
  mode: string;
  phase?: string;
  /** Intents of the steps done, oldest first (max 8). */
  done: string[];
  /** The step in hand now (the explorer's reason for its act in flight). */
  current?: string;
  lastError?: string;
  waitingFor?: BrainWait;
  /** User guidance the hands keep for the next steps. */
  hints?: string[];
};

export type BrainEventKind = "stuck" | "value" | "gate" | "done" | "failed";

export type BrainFacts = {
  turns: BrainTurn[];
  goal: string | null;
  site: string | null;
  run: BrainRun | null;
  rules: string[];
  /** Value NAMES the user gave in this message (I4). */
  gave?: string[];
  event?: BrainEventKind;
};

/** Last chat turns the brain reads. */
export const BRAIN_TURNS = 12;
const LINE_MAX = 240;
const MESSAGE_MAX = 400;

/** The words a hidden text becomes. */
export const HIDDEN_SECRET = "(hidden: it looked like a password or a code)";
export const HIDDEN_VALUE = "(hidden: it held a saved value)";

/** PII kind (scan.ts) -> the session value name a typed value is kept as (I4). */
export const PII_NAME: Readonly<Record<string, string>> = {
  pan: "session.pan", gstin: "session.gstin", aadhaar: "session.aadhaar", mobile: "session.mobile",
  email: "session.email", ifsc: "session.ifsc", account: "session.bank_account",
};
/** Plain label of a PII kind, for the user's own (masked) message and the reply. */
export const PII_LABEL: Readonly<Record<string, string>> = {
  pan: "PAN", gstin: "GSTIN", aadhaar: "Aadhaar", mobile: "mobile number", email: "email", ifsc: "IFSC", account: "bank account number",
};

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * A text made safe for the prompt: PII shapes -> `[hidden]`, digit runs of 4+ -> `[number]`; then the whole line is
 * hidden when it still looks like a secret (password / OTP words, mixed tokens) or holds a stored session value.
 * `[session.x]` tags are kept (they are names).
 */
export function blind(text: string, isValue?: IsValue, max = LINE_MAX): string {
  let t = oneLine(text);
  if (!t) return "";
  t = maskPii(t, () => "[hidden]").replace(/\d{4,}/g, "[number]");
  // Tags are names, not values: checked without them, so "[session.pan]" never reads as a mixed secret token.
  const bare = t.replace(/\[session\.[a-z0-9_]+\]/g, " ");
  if (hintHasSecret(bare)) return HIDDEN_SECRET;
  if (isValue && hintHasValue(bare, isValue)) return HIDDEN_VALUE;
  if (scanPii([bare]).length) return "[hidden]"; // fail closed: a shape maskPii did not cut
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/**
 * I4: values typed in plain chat ("my PAN is ABCDE1234F"). `found` = the session name + the value (for the vault
 * only); `forBrain` = the message with each value as its tag ("my PAN is [session.pan]"); `forChat` = the message as
 * stored in the thread ("my PAN is •••• (saved as PAN)"). A shape with no session name is masked in both.
 */
export function typedValues(raw: string): { found: { name: string; value: string; label: string }[]; forBrain: string; forChat: string } {
  const hits = findPii(raw);
  const found: { name: string; value: string; label: string }[] = [];
  for (const h of hits) {
    const name = PII_NAME[h.kind];
    if (name && !found.some((f) => f.name === name)) found.push({ name, value: h.match.trim(), label: PII_LABEL[h.kind] ?? "value" });
  }
  const forBrain = maskPii(raw, (k) => (PII_NAME[k] ? `[${PII_NAME[k]}]` : "[hidden]"));
  const forChat = maskPii(raw, (k) => `•••• (saved as ${PII_LABEL[k] ?? "a value"})`);
  return { found, forBrain, forChat };
}

/** A stored card in one line (assistant side of the chat), value-blind. */
export function cardLine(card: { t?: unknown; data?: unknown }, isValue?: IsValue): string {
  const d = (card.data ?? {}) as Record<string, unknown>;
  const str = (k: string) => (typeof d[k] === "string" ? (d[k] as string) : "");
  switch (card.t) {
    case "text": return blind(str("markdown"), isValue);
    case "run_progress": return "[the task card: live steps]";
    case "your_turn": return `[your-turn card: ${blind(String(d.kind ?? "a step"), isValue, 40)}]`;
    case "missing_data": {
      const items = Array.isArray(d.items) ? (d.items as { label?: unknown }[]) : [];
      return `[asked the user for: ${items.map((i) => blind(String(i.label ?? ""), isValue, 60)).filter(Boolean).join("; ") || "a value"}]`;
    }
    case "field_review": return "[check-the-values card before the final submit]";
    case "rule_confirm": return "[site permission card]";
    case "error": return `[error card: ${blind(str("message"), isValue, 160)}]`;
    case "result": return `[result card: ${blind(str("summary"), isValue, 160)}]`;
    default: return `[${typeof card.t === "string" ? card.t : "a"} card]`;
  }
}

const GATE_WORDS: Record<string, string> = {
  LOGIN: "the user to log in", CAPTCHA: "the user to type the captcha", OTP: "the user to enter the OTP",
  AADHAAR: "the user to enter the Aadhaar OTP", DSC: "the user to sign with DSC", EVC: "the user to verify with EVC",
  PAYMENT: "the user to pay", SUBMIT: "the user to press the final submit / send", MISSING_DATA: "a value from the user",
};

function waitLine(w: BrainWait, isValue?: IsValue): string {
  switch (w.kind) {
    case "gate": return `It waits for ${GATE_WORDS[w.gate] ?? "the user to do one step in the site tab"}.`;
    case "value": return `It waits for the user to give: ${w.items.map((i) => `${i.name} (${blind(i.label, isValue, 60)})`).join(", ")}.`;
    case "stuck": return `The hands could not do this step and asked the user to do it in the tab: ${blind(w.intent, isValue, 120)}.`;
    case "review": return "It waits for the user to check the filled values before the final submit.";
    case "away": return `The tab left the site (${blind(w.host, isValue, 60) || "another site"}); it waits for the user there.`;
    case "rule": return `It waits for the user to allow the site ${blind(w.host, isValue, 60)}.`;
  }
}

const STATUS_WORDS: Record<string, string> = {
  queued: "starting", running: "working", waiting_human: "waiting for the user", paused: "paused",
  ready_to_submit: "waiting for the user's check before submit", done: "done", failed: "failed", stopped: "stopped by the user",
};
const OPEN = new Set(["queued", "running", "waiting_human", "paused", "ready_to_submit"]);

/** True when the run can still take steer / pause / resume / stop. */
export const runIsOpen = (r: BrainRun | null | undefined) => !!r && OPEN.has(r.status);

/** The <state> block: the task, the run, what it waits for. Words only. */
export function stateText(f: BrainFacts, isValue?: IsValue): string {
  const lines: string[] = [];
  if (f.goal) lines.push(`Task of this chat: ${blind(f.goal, isValue)}`);
  if (f.site) lines.push(`Site: ${blind(f.site, isValue, 80)}`);
  const r = f.run;
  if (!r) lines.push(f.goal ? "No task is open now." : "No task yet in this chat.");
  else {
    lines.push(`The task is ${STATUS_WORDS[r.status] ?? r.status}${r.mode === "replay" ? " (a saved helper runs it)" : r.mode === "training" ? " (learning it now)" : ""}.`);
    if (!OPEN.has(r.status)) lines.push("It has ended: no task is open now.");
    if (r.done.length) lines.push(`Steps done: ${r.done.map((s, i) => `${i + 1}. ${blind(s, isValue, 80)}`).join(" ")}`);
    if (r.current) lines.push(`Step in hand: ${blind(r.current, isValue, 120)}`);
    if (r.lastError) lines.push(`Last problem: ${blind(r.lastError, isValue, 160)}`);
    if (r.waitingFor) lines.push(waitLine(r.waitingFor, isValue));
    if (r.hints?.length) lines.push(`Guidance the hands keep: ${r.hints.map((h) => blind(h, isValue, 120)).join(" | ")}`);
  }
  if (f.gave?.length) lines.push(`The user just gave: ${f.gave.join(", ")} (saved; you never see the value).`);
  return lines.join("\n");
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();

/**
 * A value check that lets words of the chat's own order through (the hands see the order anyway, like hintHasValue's
 * `order`): "chinnu" in "msg hi to chinnu" is the task, not a leaked value.
 */
export function exceptOrder(isValue: IsValue | undefined, order: string | null | undefined): IsValue | undefined {
  if (!isValue || !order) return isValue;
  const inOrder = ` ${norm(order)} `;
  return (w) => {
    const n = norm(w);
    return isValue(w) && !(n && inOrder.includes(` ${n} `));
  };
}

/** The prompt's `{{slots}}` (prompts/system/brain.md). `message` = the user's words after typedValues (or "" for an event). */
export function brainVars(f: BrainFacts, message: string, valueCheck?: IsValue): Record<string, string> {
  const isValue = exceptOrder(valueCheck, f.goal);
  const chat = f.turns.slice(-BRAIN_TURNS)
    .map((t) => `${t.role === "user" ? "user" : "you"}: ${blind(t.text, isValue)}`)
    .filter((l) => !/:\s*$/.test(l))
    .join("\n");
  return {
    chat: chat || "(empty: this is the first message)",
    state: stateText(f, isValue),
    rules: f.rules.map((r) => `- ${blind(r, isValue, 200)}`).join("\n") || "(none)",
    event: f.event ?? "(none)",
    // The user's own words are this turn's order (the hands get them as a goal or guidance, checked again there):
    // only PII shapes and secrets are cut here, a word that matches a stored value is not.
    message: message ? blind(message, exceptOrder(valueCheck, `${f.goal ?? ""} ${message}`), MESSAGE_MAX) : "(none)",
  };
}
