/**
 * "Answer from the order": a value the run needs and the session lacks is first looked for in the user's own order
 * text ("order on myntra a pant" -> session.search_query = "pant"), so the run does not stop to ask.
 *
 * ONE small-model call (`prompts/system/order-values.md`, purpose `route`, code-built forced tool). Input: the order
 * text (PII-scanned when it entered the chat, and already the explorer's goal) and the asked value NAMES with their
 * labels. Never a session value, never page text. Output: per name an exact quote from the order, or null.
 * CODE verifies every quote (substring of the order, length, not the whole long order, the name's validator, a deny
 * list of secret / gate / identity names) before it is saved as a value of THIS order's run (CORE2-1: run_values,
 * source `order`; V-2: never another run's, never the profile).
 * Anything not verified -> the caller's missing_data path, unchanged. Nothing here logs a value.
 */
import { AiError, call, type CodeTool } from "@orchesh/ai-proxy";
import { and, isBuiltInValue, putRunValue, readRunValueForTyping, runValueRows, runValues, eq, type Tx } from "@orchesh/db";
import { isSecretName, isSessionValueName, labelOfName, textHoldsValue, zAiPurpose } from "@orchesh/shared";
import { z } from "zod";
import { FROM_ORDER, checkValue } from "./sessions";

export { FROM_ORDER };
const QUOTE_MAX = 200;
const LONG_ORDER = 60;

/**
 * Words of a value name or label that are never taken from an order: secrets, gates (R4) and identity numbers.
 * Matched as whole words of the name (`session.pant_size` is fine, `session.pan` is not).
 */
const DENY = new Set([
  "password", "passwd", "passcode", "pwd", "otp", "captcha", "cvv", "cvc", "card", "pin", "mpin", "upi", "vpa",
  "aadhaar", "aadhar", "uid", "pan", "passport", "ssn", "gstin", "tan", "cin", "din", "dsc", "evc", "ifsc",
  "account", "acct", "iban", "bank", "login", "username", "userid", "secret", "token", "payment", "pay",
]);
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
// A label's bracketed note is a hint, not the value's kind: "Legal Name of the Business (As mentioned in PAN)" is a name.
const deniedName = (name: string, label: string) =>
  [...words(name), ...words(label.replace(/\([^)]*\)/g, " "))].some((w) => DENY.has(w));

const tool: CodeTool = {
  name: "order_values",
  description: "For each listed value name: an exact quote from the order text that gives the value, or null.",
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["answers"],
    properties: {
      answers: {
        type: "array",
        maxItems: 20,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["name", "quote"],
          properties: {
            name: { type: "string", maxLength: 120 },
            quote: { type: ["string", "null"], maxLength: 400 },
            // Who the value is: a person the thing goes to, the message that is said, or anything else.
            role: { type: "string", enum: ["person", "message", "other"] },
          },
        },
      },
    },
  },
};
const zOut = z.object({
  answers: z.array(z.object({ name: z.string().max(120), quote: z.string().max(400).nullable(), role: z.enum(["person", "message", "other"]).optional() })).max(20),
});
type OrderAnswer = z.output<typeof zOut>["answers"][number];

/** The order's own characters for `quote`, or null when the quote is not a piece of the order. */
function verifyQuote(order: string, quote: string | null): string | null {
  const q = (quote ?? "").trim();
  if (q.length < 1 || q.length > QUOTE_MAX) return null;
  let at = order.indexOf(q);
  // Case-insensitive only when lower-casing keeps the length (so the index maps back to the order's characters).
  if (at < 0 && order.toLowerCase().length === order.length) at = order.toLowerCase().indexOf(q.toLowerCase());
  if (at < 0) return null;
  const v = order.slice(at, at + q.length).trim();
  if (!v || (order.trim().length > LONG_ORDER && v.length >= order.trim().length)) return null;
  return v;
}

/**
 * The quote without the field name in front of it: "Legal Name Fakecorp Testing" for "Legal Name of the Business"
 * -> "Fakecorp Testing". Only when at least the first two words of the label lead the quote and something follows.
 */
function withoutLabel(quote: string | null, label: string): string | null {
  if (!quote) return quote;
  const lw = label.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const parts = quote.split(/\s+/);
  let k = 0;
  while (k < parts.length - 1 && k < lw.length && parts[k]!.toLowerCase().replace(/[^a-z0-9]/g, "") === lw[k]) k++;
  if (k < 2) return quote;
  const rest = parts.slice(k).join(" ").replace(/^[:=\-–]\s*/, "").trim();
  return rest || quote;
}

/** First words that show X is not the message ("send a message", "msg to chinnu", "send whatsapp message"). */
const NOT_MESSAGE = new Set([
  "a", "an", "the", "my", "this", "that", "it", "them", "him", "her", "to", "for", "on", "in", "of", "with", "some",
  "new", "quick", "short", "long", "voice", "whatsapp", "sms", "text", "email", "mail", "telegram", "instagram", "dm",
  "direct", "message", "msg", "money", "rs", "file", "files", "photo", "photos", "image", "pic", "document", "pdf",
  "report", "location", "contact", "payment", "link",
]);
/** Sites where "send X to <name> on <site>" means X is a message. */
const CHAT_SITES = /^(?:whatsapp|telegram|instagram|insta|messenger|signal|slack|teams|sms|imessage)\b/i;
const UNQUOTED_MAX_WORDS = 8;

/**
 * M9 H3: the message in the order, by pattern, before the AI call (pure; tested). Quoted text (“…”, "…", '…') wins
 * and is returned as written. Else "send X msg|message …", "msg|message|text X to …", and "send X to <name> on
 * <chat site>"; X must not start with a word that shows it is not the message (NOT_MESSAGE) and has at most
 * UNQUOTED_MAX_WORDS words. The order's own characters are returned (the caller still checks the value). null: none.
 */
export function messageFromOrder(order: string): string | null {
  // Review 6 Dec: quotes are read on the raw order (kept as typed) and only next to a message word; the first quote
  // anywhere ("search \"iphone 15\" … message hi") is not a message.
  const quoteRe = /“([^”]+)”|"([^"]+)"|(?:^|[\s(:])'([^']+)'(?=$|[\s.,!?)])|‘([^’]+)’/g;
  for (let m = quoteRe.exec(order); m; m = quoteRe.exec(order)) {
    const before = order.slice(Math.max(0, m.index - 30), m.index);
    if (!MESSAGE_WORD_BEFORE.test(before)) continue;
    const q = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? "").trim();
    if (q) return q;
  }
  const text = order.replace(/\s+/g, " ").trim();
  const ok = (x: string | undefined) => {
    const v = (x ?? "").trim();
    const w = v.split(" ");
    if (!v || w.length > UNQUOTED_MAX_WORDS || NOT_MESSAGE.has(w[0]!.toLowerCase())) return null;
    // "send chinnu a message saying hi": "chinnu a" is a person plus an article, not a message.
    if (ARTICLE.has(w[w.length - 1]!.toLowerCase())) return null;
    return v;
  };
  const sendMsg = /\bsend\s+(.+?)\s+(?:msg|message)\b/i.exec(text);
  if (sendMsg && ok(sendMsg[1])) return ok(sendMsg[1]);
  // "msg|text X to <name> on <chat site>", and "send X to <name> on <chat site>"; never "message mom to buy milk".
  const toOn = /(?:^|\s)(?:send|msg|message|text)\s+(.+?)\s+to\s+(\S+)(?:\s+\S+)?\s+on\s+(\S+)/i.exec(text);
  if (toOn && CHAT_SITES.test(toOn[3]!) && !TO_VERB.has(toOn[2]!.toLowerCase()) && ok(toOn[1])) return ok(toOn[1]);
  return null;
}

/** A message word just before a quote ("send", "saying", "msg:"). */
const MESSAGE_WORD_BEFORE = /\b(?:send|sending|msg|message|text|saying|say|says|write|reply|tell(?:\s+\S+)?)\W*$/i;
const ARTICLE: ReadonlySet<string> = new Set(["a", "an", "the", "my", "this"]);
/** "to <verb>" after X means X is the person ("message mom to buy milk"). */
const TO_VERB: ReadonlySet<string> = new Set([
  "buy", "call", "come", "bring", "pick", "get", "tell", "send", "pay", "check", "go", "take", "ask", "meet", "book",
  "remind", "reply", "share", "see", "be", "do", "make", "join", "wait", "stop", "start",
]);

type OrderFilled = { name: string; label: string; quote: string };

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Pure: the AI's answers, checked by code. One answer per listed name; the quote is a piece of the order (verifyQuote,
 * label words stripped); ONE quote never fills two different values (the first listed name keeps it); an answer the AI
 * marked as a person never equals the message (the hint, or a quote the AI marked as the message).
 */
export function acceptAnswers(
  text: string,
  items: { name: string; label: string }[],
  answers: readonly OrderAnswer[],
  messageHint: string | null,
): OrderFilled[] {
  const want = new Map(items.map((i) => [i.name, i]));
  const byName = new Map<string, OrderAnswer>();
  for (const a of answers) if (want.has(a.name) && !byName.has(a.name)) byName.set(a.name, a);
  const checked = items.flatMap((it) => {
    const a = byName.get(it.name);
    const quote = a ? withoutLabel(verifyQuote(text, a.quote), it.label) : null;
    return a && quote ? [{ it, quote, role: a.role ?? "other" }] : [];
  });
  const messages = [...(messageHint ? [messageHint] : []), ...checked.filter((c) => c.role === "message").map((c) => c.quote)];
  // The message answer keeps a shared quote, a person answer loses it (rank), else the listed order decides.
  const rank = (c: { role: string }) => (c.role === "message" ? 0 : c.role === "person" ? 2 : 1);
  const kept = new Set<string>();
  const used: string[] = [];
  for (const c of [...checked].sort((x, y) => rank(x) - rank(y))) {
    if (c.role === "person" && messages.some((m) => sameText(m, c.quote))) continue;
    if (used.some((u) => sameText(u, c.quote))) continue;
    used.push(c.quote);
    kept.add(c.it.name);
  }
  const out = checked.filter((c) => kept.has(c.it.name)).map((c) => ({ name: c.it.name, label: c.it.label, quote: c.quote }));
  return out;
}

/**
 * Tries to fill `items` (value names + labels) of the run `ctx.runId` from `order`, that run's own order. M9 H3: a
 * message-like value is first taken by pattern (`messageFromOrder`, no AI). Then one AI call at most for the rest;
 * none when the order is empty or no item may be taken from an order. Only names the run does not hold a valid value
 * of are filled (`replace`: also a value an order gave, source `order`); a value the user typed or a file gave is
 * never overwritten. AiError -> [] (the ai_usage row stays in the caller's tx). Returns what was saved (the quote is
 * the user's own order text).
 */
export async function fillFromOrder(
  tx: Tx,
  ctx: { userId: string; sessionId: string; runId: string; runTokenCap?: number },
  order: string,
  items: { name: string; label: string; why?: string }[],
  opts: { replace?: boolean } = {},
): Promise<OrderFilled[]> {
  const text = order.replace(/\s+/g, " ").trim().slice(0, 500);
  if (!text) return [];
  const rows = new Map((await tx.select({ name: runValues.name, source: runValues.source, valid: runValues.valid, token: runValues.vaultToken })
    .from(runValues).where(eq(runValues.runId, ctx.runId))).map((r) => [r.name, r]));
  const seen = new Set<string>();
  const todo = items.map((i) => ({
    name: i.name, label: i.label.replace(FROM_ORDER, "").trim().slice(0, 100) || i.name, why: i.why?.replace(/\s+/g, " ").trim().slice(0, 120),
  })).filter((i) => {
    if (seen.has(i.name) || !isSessionValueName(i.name) || deniedName(i.name, i.label)) return false;
    seen.add(i.name);
    const r = rows.get(i.name);
    if (!r || !r.token || !r.valid) return true; // missing, asked or failing: may be filled
    return !!opts.replace && r.source === "order"; // only a value the order gave; never one the user typed
  }).slice(0, 20);
  if (!todo.length) return [];
  // The message found by pattern is only a HINT for the AI (owner 9 Dec: "Contact name to message" took "hi" because its
  // label had the word message). The AI assigns each quote to a value name; code verifies it (acceptAnswers).
  const saved: OrderFilled[] = [];
  const hint = messageFromOrder(text);
  const rest = todo;
  let out: z.output<typeof zOut>;
  try {
    ({ output: out } = await call(
      {
        purpose: zAiPurpose.enum.route, prompt: "order-values", schema: zOut, tool,
        // `why`: the explorer's step intent ("search the chat of the person to message"). A page label alone ("Search")
        // did not tell the small model that "chinnu" in "message hi to chinnu on whatsapp" is the search term.
        vars: { order: text, hint: hint ? `Message found by pattern (a hint, not an answer): ${hint}` : "No message found by pattern.", values: rest.map((i) => `- ${i.name}: ${i.label}${i.why ? ` (step: ${i.why})` : ""}`).join("\n") },
      },
      { tx, userId: ctx.userId, sessionId: ctx.sessionId, runId: ctx.runId, ...(ctx.runTokenCap ? { runTokenCap: ctx.runTokenCap } : {}) },
    ));
  } catch (e) {
    if (e instanceof AiError) return saved;
    throw e;
  }
  for (const f of acceptAnswers(text, rest, out.answers, hint)) {
    const c = checkValue(f.name, f.quote);
    if ("error" in c) continue;
    await putRunValue(tx, { userId: ctx.userId, runId: ctx.runId, name: f.name, value: c.value, source: "order", label: f.label });
    saved.push(f);
  }
  return saved;
}

/**
 * 9 Dec: the user corrects the order while the run works ("search for chinnu, not hi"). Code reads the order WITH the
 * correction again for the values this run took from the order (source `order`; never a value the user typed) and
 * returns only those whose value really changed (new quote differs from the old one). Same checks as `fillFromOrder`.
 */
export async function reapplyOrderValues(
  tx: Tx,
  ctx: { userId: string; sessionId: string; runId: string; runTokenCap?: number },
  goal: string,
  correction: string,
): Promise<OrderFilled[]> {
  const rows = await tx.select({ name: runValues.name, label: runValues.label }).from(runValues)
    .where(and(eq(runValues.runId, ctx.runId), eq(runValues.source, "order")));
  if (!rows.length) return [];
  const before = new Map<string, string>();
  for (const r of rows) before.set(r.name, (await readRunValueForTyping(tx, ctx.runId, r.name))?.value ?? "");
  const filled = await fillFromOrder(tx, ctx, `${goal} ${correction}`, rows.map((r) => ({ name: r.name, label: r.label ?? r.name })), { replace: true });
  return filled.filter((f) => !sameText(before.get(f.name) ?? "", f.quote));
}

// ── CORE3-VALS: the order's values up front ────────────────────────────────────────────────────────────────

const proposeTool: CodeTool = {
  name: "order_propose",
  description: "The values the order text gives: a session value name, a plain label and an exact quote from the order for each.",
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["values"],
    properties: {
      values: {
        type: "array",
        maxItems: 8,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["name", "label", "quote"],
          properties: { name: { type: "string", maxLength: 80 }, label: { type: "string", maxLength: 60 }, quote: { type: "string", maxLength: 400 } },
        },
      },
    },
  },
};
const zPropose = z.object({
  values: z.array(z.object({ name: z.string().max(80), label: z.string().max(60), quote: z.string().max(400) })).max(8),
});

/**
 * A learning run (no saved skill) is created from an order: ONE small-model call names the values the order gives
 * (`name`, `label`, `quote`), and code checks each one like `fillFromOrder` does (a session value name, not a secret or
 * gate name, the quote is in the order, the name's validator) before it is saved as a value of THIS run (source `order`).
 * A value the run already holds (typed by the user, or from an earlier order) is never overwritten. AiError: nothing
 * is saved and the run goes on as before (the explorer still asks for a missing value). Returns what was saved.
 */
export async function proposeFromOrder(
  tx: Tx,
  ctx: { userId: string; sessionId: string; runId: string; runTokenCap?: number },
  order: string,
): Promise<OrderFilled[]> {
  const text = order.replace(/\s+/g, " ").trim().slice(0, 500);
  if (!text) return [];
  let out: z.output<typeof zPropose>;
  try {
    ({ output: out } = await call(
      { purpose: zAiPurpose.enum.route, prompt: "order-propose", schema: zPropose, tool: proposeTool, vars: { order: text } },
      { tx, userId: ctx.userId, sessionId: ctx.sessionId, runId: ctx.runId, ...(ctx.runTokenCap ? { runTokenCap: ctx.runTokenCap } : {}) },
    ));
  } catch (e) {
    if (e instanceof AiError) return [];
    throw e;
  }
  const held = new Map((await tx.select({ name: runValues.name, token: runValues.vaultToken, valid: runValues.valid }).from(runValues).where(eq(runValues.runId, ctx.runId))).map((r) => [r.name, r]));
  const saved: OrderFilled[] = [];
  const seen = new Set<string>();
  for (const p of out.values) {
    const label = p.label.replace(FROM_ORDER, "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (seen.has(p.name) || !label || !isSessionValueName(p.name) || isBuiltInValue(p.name) || deniedName(p.name, label)) continue;
    seen.add(p.name);
    const h = held.get(p.name);
    if (h?.token && h.valid) continue; // never overwrite a value the run holds (the user's own typing wins)
    const quote = withoutLabel(verifyQuote(text, p.quote), label);
    if (!quote) continue;
    const c = checkValue(p.name, quote);
    if ("error" in c) continue;
    // R2: a name that holds the value ("session.chinnu") would carry it into recipes and every later AI call: dropped.
    if (textHoldsValue(p.name.slice("session.".length), c.value)) continue;
    // A label that holds it ("chinnu") is replaced by the name's own words.
    const safe = textHoldsValue(label, c.value) ? labelOfName(p.name) : label;
    await putRunValue(tx, { userId: ctx.userId, runId: ctx.runId, name: p.name, value: c.value, source: "order", label: safe });
    saved.push({ name: p.name, label: safe, quote });
  }
  return saved;
}

/**
 * R2: the label an asked value gets. When the AI's label holds the words of a value this run already holds, it is the
 * name's own words instead (a label goes into step names, the field map and recipes). Secrets are never read.
 */
export async function cleanLabel(tx: Tx, runId: string, name: string, label: string): Promise<string> {
  const rows = (await runValueRows(tx, runId, { builtIns: false })).filter((r) => r.filled && r.valid && !isSecretName(r.name));
  for (const r of rows) {
    const v = await readRunValueForTyping(tx, runId, r.name);
    if (v?.value && textHoldsValue(label, v.value)) return labelOfName(name);
  }
  return label;
}
