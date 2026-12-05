/**
 * "Answer from the order": a value the run needs and the session lacks is first looked for in the user's own order
 * text ("order on myntra a pant" -> session.search_query = "pant"), so the run does not stop to ask.
 *
 * ONE small-model call (`prompts/system/order-values.md`, purpose `route`, code-built forced tool). Input: the order
 * text (PII-scanned when it entered the chat, and already the explorer's goal) and the asked value NAMES with their
 * labels. Never a session value, never page text. Output: per name an exact quote from the order, or null.
 * CODE verifies every quote (substring of the order, length, not the whole long order, the name's validator, a deny
 * list of secret / gate / identity names) before it is saved through the normal session-value write path.
 * Anything not verified -> the caller's missing_data path, unchanged. Nothing here logs a value.
 */
import { AiError, call, type CodeTool } from "@orchesh/ai-proxy";
import { putSessionValue, type Tx } from "@orchesh/db";
import { isSessionValueName, zAiPurpose } from "@orchesh/shared";
import { z } from "zod";
import { FROM_ORDER, checkValue, sessionValueRows } from "./sessions";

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
export const deniedName = (name: string, label: string) =>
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
          properties: { name: { type: "string", maxLength: 120 }, quote: { type: ["string", "null"], maxLength: 400 } },
        },
      },
    },
  },
};
const zOut = z.object({
  answers: z.array(z.object({ name: z.string().max(120), quote: z.string().max(400).nullable() })).max(20),
});

/** The order's own characters for `quote`, or null when the quote is not a piece of the order. */
export function verifyQuote(order: string, quote: string | null): string | null {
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
export function withoutLabel(quote: string | null, label: string): string | null {
  if (!quote) return quote;
  const lw = label.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const parts = quote.split(/\s+/);
  let k = 0;
  while (k < parts.length - 1 && k < lw.length && parts[k]!.toLowerCase().replace(/[^a-z0-9]/g, "") === lw[k]) k++;
  if (k < 2) return quote;
  const rest = parts.slice(k).join(" ").replace(/^[:=\-–]\s*/, "").trim();
  return rest || quote;
}

export type OrderFilled = { name: string; label: string; quote: string };

/**
 * Tries to fill `items` (session value names + labels) from `order`. One AI call at most; none when the order is
 * empty or no item may be taken from an order. `replace`: also overwrite values that came from an earlier order
 * (replay with a new order); a value the user typed or a file gave is never overwritten. AiError -> [] (the
 * ai_usage row stays in the caller's tx). Returns what was saved (the quote is the user's own order text).
 */
export async function fillFromOrder(
  tx: Tx,
  ctx: { userId: string; sessionId: string; runId?: string; runTokenCap?: number },
  order: string,
  items: { name: string; label: string; why?: string }[],
  opts: { replace?: boolean } = {},
): Promise<OrderFilled[]> {
  const text = order.replace(/\s+/g, " ").trim().slice(0, 500);
  if (!text) return [];
  const rows = new Map((await sessionValueRows(tx, ctx.sessionId)).map((r) => [r.name, r]));
  const seen = new Set<string>();
  const todo = items.map((i) => ({
    name: i.name, label: i.label.replace(FROM_ORDER, "").trim().slice(0, 100) || i.name, why: i.why?.replace(/\s+/g, " ").trim().slice(0, 120),
  })).filter((i) => {
    if (seen.has(i.name) || !isSessionValueName(i.name) || deniedName(i.name, i.label)) return false;
    seen.add(i.name);
    const r = rows.get(i.name);
    if (!r || !r.filled || !r.valid) return true; // missing, asked or failing: may be filled
    return !!opts.replace && r.label.endsWith(FROM_ORDER); // only a value an earlier order gave; never one the user typed
  }).slice(0, 20);
  if (!todo.length) return [];
  let out: z.output<typeof zOut>;
  try {
    ({ output: out } = await call(
      {
        purpose: zAiPurpose.enum.route, prompt: "order-values", schema: zOut, tool,
        // `why`: the explorer's step intent ("search the chat of the person to message"). A page label alone ("Search")
        // did not tell the small model that "chinnu" in "message hi to chinnu on whatsapp" is the search term.
        vars: { order: text, values: todo.map((i) => `- ${i.name}: ${i.label}${i.why ? ` (step: ${i.why})` : ""}`).join("\n") },
      },
      { tx, userId: ctx.userId, sessionId: ctx.sessionId, ...(ctx.runId ? { runId: ctx.runId } : {}), ...(ctx.runTokenCap ? { runTokenCap: ctx.runTokenCap } : {}) },
    ));
  } catch (e) {
    if (e instanceof AiError) return [];
    throw e;
  }
  const want = new Map(todo.map((i) => [i.name, i]));
  const saved: OrderFilled[] = [];
  for (const a of out.answers) {
    const it = want.get(a.name);
    if (!it) continue;
    want.delete(a.name); // one answer per name
    const quote = withoutLabel(verifyQuote(text, a.quote), it.label);
    if (!quote) continue;
    const c = checkValue(it.name, quote);
    if ("error" in c) continue;
    await putSessionValue(tx, { userId: ctx.userId, sessionId: ctx.sessionId, name: it.name, value: c.value, source: "ai_ask", label: `${it.label}${FROM_ORDER}`.slice(0, 120) });
    saved.push({ name: it.name, label: it.label, quote });
  }
  return saved;
}
