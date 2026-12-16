/**
 * M5 memory, pure parts (DECISIONS_LOG D-mem1). The DB store is packages/db/src/memories.ts; the chat side is
 * app/(app)/chat/actions.ts; the end of a run is lib/task-end.ts; the explorer is engine/explorer.ts.
 *
 * - D3 taught rules: "remember …" / "always …" / "never …" is decided by code (no AI call), like VCFO `teachingFrom`.
 * - D6 safety: a rule, a recent message or an outcome step that looks like PII (scanPii), a secret (hintHasSecret) or
 *   a stored session value (hintHasValue, bind hashes only) is refused or skipped, never masked and kept (FirmOS
 *   `refuseCredential` pattern). Texts are never logged or audited.
 * - D5 outcome line and D2 rolling summary: plain code from step intents (the AI never saw a value, R2; checked again).
 * - C2: the follow-up context of a chat: earlier goal, summary, last user messages.
 */
import { scanPii } from "@orchesh/ai-proxy";
import { MEMORY_TEXT_MAX, type MemoryRow } from "@orchesh/db";
import type { MemoryScope } from "@orchesh/shared";
import { gateKindOfText, isOrderSubmitText } from "@orchesh/snapshot";
import { followUpGuide } from "../chat-turn";
import { isGovHost } from "../gov";
import { hintHasSecret, hintHasValue } from "../engine/hints";

/** Checks one text against the stored session values (bind hashes; case and spaces do not count). */
export type IsValue = (words: string) => boolean;

export const REFUSED_WORDS = "Not kept: it looked like personal data or a secret.";
export const rememberedWords = (text: string) => `I'll remember: ${text}`;
/** M8 F5: the question after a hint led to a step that worked (a PROPOSED site rule; [keep this] / [forget]). */
export const ruleAskWords = (host: string) => `That worked. Keep your hint as a rule for ${host}?`;

// ── D3: the remember command ───────────────────────────────────────────────

const LEAD = /^\s*(?:please\s+)?(?:remember(?:\s+(?:that|to))?\b|always\b|never\b)\s*[:,-]?\s*/i;
/** "Never mind" and "always wondered …" are talk, not teaching (VCFO NOT_A_RULE). */
const NOT_A_RULE = /^\s*(?:never\s*mind\b|(?:always|never)\s+(?:wondered|thought|knew|understood|heard|seen|been|was|were|had|got|liked|wanted)\b)/i;
const EVERYWHERE = /\s*\b(?:everywhere|on (?:every|all|any) sites?|on all websites|for me|for all (?:sites|tasks)|in every (?:task|chat))\b\s*/i;
const THIS_SUBAGENT = /\s*\bfor this (?:subagent|helper)\b\s*/i;

/** A chat task's site as a rule key: the host name (chat_task_state keeps an origin for the dev simulator). */
export function siteKey(site: string | null | undefined): string | null {
  if (!site) return null;
  if (!/^[a-z]+:\/\//i.test(site)) return site.toLowerCase();
  return URL.canParse(site) ? new URL(site).hostname : null;
}

type Teaching = { text: string; scope: MemoryScope; scopeKey: string | null };

/**
 * A chat message that teaches a rule, or null. `site`: the host the chat's task works on (chat_task_state);
 * `namedHost`: the first host the message names (the caller's extractHosts); `subagentId`: the saved subagent the
 * chat's task replays. Scope: "for this subagent" (with a subagent) > a named host > "everywhere" / "for me" > the
 * chat's site > me. "always" / "never" stay in the rule; "remember (that|to)" and the scope words are dropped.
 */
export function teachingFrom(message: string, ctx: { site: string | null; subagentId: string | null; namedHost: string | null }): Teaching | null {
  const m = LEAD.exec(message);
  if (!m || !m[0].trim() || message.trim().endsWith("?") || NOT_A_RULE.test(message)) return null;
  const lead = m[0].trim().toLowerCase();
  const keep = lead.startsWith("always") ? "Always" : lead.startsWith("never") ? "Never" : "";
  let body = message.slice(m[0].length);
  let scope: Teaching | null = null;
  if (THIS_SUBAGENT.test(body)) {
    body = body.replace(THIS_SUBAGENT, " ");
    if (ctx.subagentId) scope = { text: "", scope: "subagent", scopeKey: ctx.subagentId };
  }
  const everywhere = EVERYWHERE.test(body);
  if (everywhere) body = body.replace(EVERYWHERE, " ");
  if (!scope) {
    const host = ctx.namedHost && ctx.namedHost !== ctx.site ? ctx.namedHost : null;
    scope = host ? { text: "", scope: "site", scopeKey: host }
      : !everywhere && ctx.site ? { text: "", scope: "site", scopeKey: ctx.site }
      : { text: "", scope: "me", scopeKey: null };
  }
  const rule = body.replace(/\s+([,.:;])/g, "$1").replace(/^[\s,.:;-]+|[\s,:;-]+$/g, "").replace(/\s+/g, " ");
  if (rule.length < 4) return null;
  const text = (keep ? `${keep} ${rule}` : rule.charAt(0).toUpperCase() + rule.slice(1)).slice(0, MEMORY_TEXT_MAX).trim();
  return { ...scope, text };
}

// ── D6: safety ─────────────────────────────────────────────────────────────

/** True: do not keep this text (PII shape, a secret-looking token, or a stored session value not in `order`). */
export function memoryRefused(text: string, isValue?: IsValue, order?: string | null): boolean {
  return scanPii([text]).length > 0 || hintHasSecret(text) || (!!isValue && hintHasValue(text, isValue, order));
}

// ── D-free: rules that ask ─────────────────────────────────────────────────

const ASKS = /\b(ask|asks|asking|confirm|confirms|confirmation|approval|approve|permission|check with me|checks? with me|wait for (?:me|my)|get my (?:ok|okay|yes|go[- ]?ahead)|let me (?:check|review|approve|see))\b/i;
const FINAL = /\b(send|sending|submit|submitting|click|press)\b/i;
/**
 * D-free: does this taught rule only make the agent ask before a plain Send / Submit? With free mode ON such a rule is not
 * given to the explorer (it would turn an approve gate into a your_turn card). The rule stays saved and approved: with free
 * mode OFF it applies as before. A rule is KEPT (never dropped) when the gate classifier (gates.ts RULES, the one list) gives
 * its text any class other than SUBMIT (PAYMENT, OTP, CAPTCHA, DSC, EVC, AADHAAR, LOGIN ...), or it names a government host
 * (Pay stays the owner's, 8 Dec). A rule about filing a return names no send or submit word here and is kept too.
 */
export const asksBeforeSend = (text: string): boolean => {
  if (!ASKS.test(text) || !FINAL.test(text)) return false;
  const kind = gateKindOfText(text);
  if (kind !== undefined && kind !== "SUBMIT") return false;
  if (isOrderSubmitText(text)) return false; // run 4: "Submit order" on a button is a plain submit; a taught rule about orders stays the owner's

  return !(text.toLowerCase().match(/[a-z0-9.-]+/g) ?? []).some((w) => isGovHost(w));
};

// ── D3: the explorer rules block ───────────────────────────────────────────

export const RULES_HEADING = "Rules the user taught you:";
/** The rules block is at most this long, so hints and the guide keep room in the 4000-char guide. */
const RULES_CHARS = 1500;

/** "Rules the user taught you:" + one line per rule, cut at RULES_CHARS (whole lines). Empty when there is none. */
export function rulesBlock(rules: readonly Pick<MemoryRow, "text">[]): string {
  let out = "";
  for (const r of rules) {
    const next = `${out || RULES_HEADING}\n- ${r.text.replace(/\s+/g, " ").trim()}`;
    if (next.length > RULES_CHARS) break;
    out = next;
  }
  return out;
}

/** Explorer `guide` var: the rules block first (the 4000-char cut never drops it), then the hints and the guide. */
export function guideWithRules(guide: string | undefined, rules: readonly Pick<MemoryRow, "text">[]): string | undefined {
  const block = rulesBlock(rules);
  if (!block) return guide;
  return guide ? `${block}\n\n${guide}` : block;
}

// ── D5: the outcome line ───────────────────────────────────────────────────

export const OUTCOME_MAX = 200;

const END_WORDS: Record<string, string> = {
  done: "done", failed: "stopped with an error", stopped: "stopped by you", paused: "paused",
  ready_to_submit: "waiting for you to press submit", needs_repair: "needs repair",
};

/** What the user does at an R4 gate, for "waiting for you to …". */
export function gateWords(kind: string): string {
  const w: Record<string, string> = { LOGIN: "log in", OTP: "enter the OTP", CAPTCHA: "solve the captcha", PAYMENT: "pay", SUBMIT: "press submit" };
  return w[kind] ?? `do the ${kind.toLowerCase().replace(/_/g, " ")} step`;
}

/**
 * One line of what the run did, e.g. "open a chat app, search chat, type message — waiting for you to press submit".
 * From step intents only (names, never values); an intent that still looks like PII, a secret or a session value is
 * dropped. Too long: the newest steps stay, after "(+n earlier)".
 */
export function outcomeLine(o: { intents: readonly string[]; status: string; waitingFor?: string; isValue?: IsValue }): string {
  const end = o.status === "waiting_human" ? (o.waitingFor ? `waiting for you to ${o.waitingFor}` : "waiting for you") : END_WORDS[o.status] ?? o.status;
  const steps = o.intents.map((s) => s.replace(/\s+/g, " ").trim().slice(0, 80)).filter((s) => s && !memoryRefused(s, o.isValue));
  const tail = ` — ${end}`;
  if (!steps.length) return `no step done${tail}`.slice(0, OUTCOME_MAX);
  let kept = steps.length;
  const line = (k: number) => `${k < steps.length ? `(+${steps.length - k} earlier) ` : ""}${steps.slice(steps.length - k).join(", ")}${tail}`;
  while (kept > 1 && line(kept).length > OUTCOME_MAX) kept--;
  return line(kept).slice(0, OUTCOME_MAX);
}

// ── D2: the rolling summary ────────────────────────────────────────────────

export const SUMMARY_MAX = 1200;

/** The chat summary with `line` added last; the oldest lines go until it fits SUMMARY_MAX. Deterministic, no AI. */
export function rollSummary(prev: string | null | undefined, line: string): string {
  const lines = [...(prev ?? "").split("\n"), line].map((l) => l.trim()).filter(Boolean);
  while (lines.length > 1 && lines.join("\n").length > SUMMARY_MAX) lines.shift();
  return lines.join("\n").slice(0, SUMMARY_MAX);
}

// ── C2: the conversation in the prompt ─────────────────────────────────────

const RECENT_MESSAGES = 5;
const MESSAGE_CHARS = 200;

/** One user message as the explorer may see it, or null (a placeholder line, PII, a secret or a session value). */
function userLine(raw: string, isValue?: IsValue, order?: string | null): string | null {
  const s = raw.replace(/\s+/g, " ").trim();
  // "(Order not kept …)", "(answer saved for: …)": placeholders the app wrote instead of the words.
  if (!s || s.startsWith("(")) return null;
  const t = s.slice(0, MESSAGE_CHARS).trim();
  return memoryRefused(s, isValue, order) ? null : t;
}

/** The last RECENT_MESSAGES user messages that may go to the explorer, oldest first. `newestFirst`: their texts. */
export function recentUserLines(newestFirst: readonly string[], isValue?: IsValue, order?: string | null): string[] {
  const out: string[] = [];
  for (const m of newestFirst) {
    const l = userLine(m, isValue, order);
    if (l) out.push(l);
    if (out.length >= RECENT_MESSAGES) break;
  }
  return out.reverse();
}

/**
 * The explorer guide context of a follow-up in a chat (extends D-core1 `followUpGuide`): the earlier goal, the chat's
 * rolling summary and the user's recent messages (`newestFirst`; shown oldest first). Every part is checked again (PII, secret, session
 * value not in `order`); undefined when nothing is left.
 */
export function chatContext(c: { prevGoal: string; summary: string | null; newestFirst: readonly string[]; isValue?: IsValue; order?: string | null }): string | undefined {
  const parts: string[] = [];
  const goal = followUpGuide(c.prevGoal);
  if (goal && !memoryRefused(c.prevGoal, c.isValue, c.order)) parts.push(goal);
  const summary = (c.summary ?? "").split("\n").filter((l) => l.trim() && !memoryRefused(l, c.isValue, c.order)).join("\n");
  if (summary) parts.push(`What happened so far in this chat:\n${summary}`);
  const msgs = recentUserLines(c.newestFirst, c.isValue, c.order);
  if (msgs.length) parts.push(`The user's recent messages (oldest first):\n${msgs.map((m) => `- ${m}`).join("\n")}`);
  return parts.length ? parts.join("\n\n") : undefined;
}
