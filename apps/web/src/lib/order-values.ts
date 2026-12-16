/**
 * "Answer from the order": a value the run needs and the session lacks is first looked for in the user's own order
 * text ("order on shopkart a pant" -> session.search_query = "pant"), so the run does not stop to ask.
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
import { isSecretName, isSessionValueName, labelOfName, textHoldsValue, validatorOfName, zAiPurpose } from "@orchesh/shared";
import { z } from "zod";
import { REPEAT_COUNT_NAME } from "./engine/extend-types";
import { FROM_ORDER, checkValue, sessionFileNames } from "./sessions";
import { modelOpt } from "./ai/models";
import { oneCallSteps } from "./policy";
import { hiddenValueNames, orderTaggedNames } from "./brain/context";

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
          required: ["name", "quote", "role"],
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
  answers: z.array(z.object({ name: z.string().max(120), quote: z.string().max(400).nullable(), role: z.enum(["person", "message", "other"]) })).max(20),
});
type OrderAnswer = z.output<typeof zOut>["answers"][number];
/** Who a value of the order is: the person the thing goes to, the message that is said, or anything else. */
export type ValueRole = OrderAnswer["role"];

/** The order's own characters for `quote`, or null when the quote is not a piece of the order. */
function verifyQuote(order: string, quote: string | null): string | null {
  const q = (quote ?? "").trim();
  if (q.length < 1 || q.length > QUOTE_MAX) return null;
  // Live run 13 (msg-send-l1): the quote "…" (a cut mark, no word in it) was taken as the message and typed. A value has a letter or a digit.
  if (!/[\p{L}\p{N}]/u.test(q)) return null;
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

const wordsIn = (t: string) => t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** The value's words, all of them and in order, are words of the name (`session.chinnu` = "chinnu"). */
export function nameIsValue(name: string, value: string): boolean {
  const n = wordsIn(name.replace(/^session\./, "")), v = wordsIn(value);
  if (!v.length) return false;
  for (let i = 0; i + v.length <= n.length; i++) if (v.every((w, j) => n[i + j] === w)) return true;
  return false;
}

type OrderFilled = { name: string; label: string; quote: string; role?: ValueRole };

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** [start, end) of the first place `quote` sits in `text` that no span in `taken` covers (case-insensitive), or null. */
function freeSpan(text: string, quote: string, taken: readonly [number, number][]): [number, number] | null {
  const fold = text.toLowerCase().length === text.length; // lower-casing keeps the offsets
  const hay = fold ? text.toLowerCase() : text;
  const needle = fold ? quote.toLowerCase() : quote;
  const word = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
  const places: { span: [number, number]; whole: boolean }[] = [];
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) {
    const end = at + needle.length;
    const whole = !(word(hay[at - 1]) && word(needle[0])) && !(word(hay[end]) && word(needle[needle.length - 1]));
    places.push({ span: [at, end], whole });
  }
  // A whole-word place first ("hi" is not the "hi" inside "chinnu"); a quote that only sits inside a word still counts.
  const pool = places.some((p) => p.whole) ? places.filter((p) => p.whole) : places;
  for (const { span: [at, end] } of pool) if (!taken.some(([s0, e0]) => at < e0 && end > s0)) return [at, end];
  return null;
}

/**
 * Pure: the AI's answers, checked by code. One answer per listed name; the quote is a piece of the order (verifyQuote,
 * label words stripped); every value sits on its OWN place in the order (a span): one piece of the order never fills two
 * values, but the same word at two places can ("text hi to hi on chatapp"). When answers compete for a place the one
 * the AI marked `message` wins, then `other`, then `person`: a person is never the message. No word list decides a slot.
 */
export function acceptAnswers(
  text: string,
  items: { name: string; label: string }[],
  answers: readonly OrderAnswer[],
): OrderFilled[] {
  const byName = new Map<string, OrderAnswer>();
  const listed = new Set(items.map((i) => i.name));
  for (const a of answers) if (listed.has(a.name) && !byName.has(a.name)) byName.set(a.name, a);
  const checked = items.flatMap((it) => {
    const a = byName.get(it.name);
    const quote = a ? withoutLabel(verifyQuote(text, a.quote), it.label) : null;
    return a && quote ? [{ it, quote, role: a.role }] : [];
  });
  const rank = (c: { role: string }) => (c.role === "message" ? 0 : c.role === "person" ? 2 : 1);
  const taken: [number, number][] = [];
  const kept = new Set<string>();
  for (const c of [...checked].sort((x, y) => rank(x) - rank(y))) {
    const span = freeSpan(text, c.quote, taken);
    if (!span) continue;
    taken.push(span);
    kept.add(c.it.name);
  }
  return checked.filter((c) => kept.has(c.it.name)).map((c) => ({ name: c.it.name, label: c.it.label, quote: c.quote, role: c.role }));
}

/**
 * Tries to fill `items` (value names + labels) of the run `ctx.runId` from `order`, that run's own order. M9 H3: One
 * AI call at most (no pattern fills a value: an AiError saves nothing and the run asks);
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
  opts: { replace?: boolean; accept?: (f: OrderFilled) => boolean } = {},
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
  // The AI assigns each quote to a value name and says its role (owner 9 Dec: "Contact name to message" took "hi" because
  // its label had the word message). Code only verifies (acceptAnswers); no word list picks a slot.
  const saved: OrderFilled[] = [];
  const rest = todo;
  let out: z.output<typeof zOut>;
  try {
    ({ output: out } = await call(
      {
        // D-fastA (option A): the text to type is looked up by the small model (MODEL_SMALL; code verifies every quote below).
        purpose: zAiPurpose.enum.route, prompt: "order-values", schema: zOut, tool, ...(oneCallSteps() ? { tier: "small" as const } : modelOpt("route")),
        // `why`: the explorer's step intent ("search the chat of the person to message"). A page label alone ("Search")
        // did not tell the small model that "chinnu" in "message hi to chinnu on chatapp" is the search term.
        vars: { order: text, values: rest.map((i) => `- ${i.name}: ${i.label}${i.why ? ` (step: ${i.why})` : ""}`).join("\n") },
      },
      { tx, userId: ctx.userId, sessionId: ctx.sessionId, runId: ctx.runId, ...(ctx.runTokenCap ? { runTokenCap: ctx.runTokenCap } : {}) },
    ));
  } catch (e) {
    if (e instanceof AiError) return saved;
    throw e;
  }
  for (const f of acceptAnswers(text, rest, out.answers)) {
    if (opts.accept && !opts.accept(f)) continue;
    const c = checkValue(f.name, f.quote);
    if ("error" in c) continue;
    // R2: a name that IS its own value ("session.chinnu" from a plan item "Search chinnu") would carry the value into
    // recipes and every later AI call: never filled. All the value's words, in order, in the name ("session.song" for
    // "husn song" is a kind, not the value).
    if (nameIsValue(f.name, c.value)) continue;
    await putRunValue(tx, { userId: ctx.userId, runId: ctx.runId, name: f.name, value: c.value, source: "order", label: f.label });
    saved.push(f);
  }
  return saved;
}

/** The run's order values re-read after the user's correction: what changed, and what the correction named but already was. */
export type Reapplied = { changed: OrderFilled[]; same: OrderFilled[] };

/**
 * 9 Dec: the user corrects the order while the run works ("search for chinnu, not hi"). Code reads the user's OWN words
 * (`correction`, first in the text so the 500-char cut never drops it, then the order as context) again for the values
 * this run took from the order (source `order`; never a value the user typed, never a code-owned name). A new value is
 * taken only when its quote comes from the correction itself (an unrelated steer cannot flip a value by re-quoting the
 * order). Same checks as `fillFromOrder`. `same`: the correction names a value that already holds it.
 */
export async function reapplyOrderValues(
  tx: Tx,
  ctx: { userId: string; sessionId: string; runId: string; runTokenCap?: number },
  goal: string,
  correction: string,
): Promise<Reapplied> {
  const none: Reapplied = { changed: [], same: [] };
  const words = correction.replace(/\s+/g, " ").trim().slice(0, 200);
  if (!words) return none;
  const rows = (await tx.select({ name: runValues.name, label: runValues.label }).from(runValues)
    .where(and(eq(runValues.runId, ctx.runId), eq(runValues.source, "order")))).filter((r) => r.name !== REPEAT_COUNT_NAME && !isBuiltInValue(r.name));
  if (!rows.length) return none;
  const before = new Map<string, string>();
  for (const r of rows) before.set(r.name, (await readRunValueForTyping(tx, ctx.runId, r.name))?.value ?? "");
  // The quote must stand as its own word(s) inside the correction ("hi" is not in "which").
  const inWords = (q: string) => {
    const t = q.trim();
    if (!t) return false;
    const esc = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, "iu").test(words);
  };
  const same: OrderFilled[] = [];
  const changed = await fillFromOrder(tx, ctx, `${words} (the order: ${goal})`, rows.map((r) => ({ name: r.name, label: r.label ?? r.name })), {
    replace: true,
    accept: (f) => {
      if (!inWords(f.quote)) return false;
      if (sameText(before.get(f.name) ?? "", f.quote)) { same.push(f); return false; }
      return true;
    },
  });
  return { changed, same };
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
          required: ["name", "label", "quote", "role"],
          properties: {
            name: { type: "string", maxLength: 80 }, label: { type: "string", maxLength: 60 }, quote: { type: "string", maxLength: 400 },
            // Owner 15 Dec ("send hi to <person>" typed "hi" into the contact search): who the value is, as in order_values.
            role: { type: "string", enum: ["person", "message", "other"] },
          },
        },
      },
    },
  },
};
const zPropose = z.object({
  values: z.array(z.object({ name: z.string().max(80), label: z.string().max(60), quote: z.string().max(400), role: z.enum(["person", "message", "other"]) })).max(8),
});

/** Order of who keeps a contested piece of the order: the message, then anything else, then a person (a person is never the message). */
const roleRank = (r: ValueRole) => (r === "message" ? 0 : r === "person" ? 2 : 1);

/**
 * Pure (owner 15 Dec, "send hi to <person> on chatapp": session.contact = "hi" was typed into the contact search): which
 * proposals keep their piece of the order. A proposal whose quote can sit only on the SAME place of the order as a value
 * of another role is dropped (contact "hi" and message "hi" for one "hi": the message keeps it, the contact is asked or
 * read later from the step). The same word at two places fills both; two names of one role may share a place. The AI's
 * roles decide, no word list. Returns the indexes of the proposals kept.
 */
export function keepProposals(text: string, props: readonly { quote: string; role: ValueRole }[]): Set<number> {
  const taken: { span: [number, number]; role: ValueRole }[] = [];
  const kept = new Set<number>();
  const order = props.map((p, i) => ({ p, i })).sort((a, b) => roleRank(a.p.role) - roleRank(b.p.role) || a.i - b.i);
  for (const { p, i } of order) {
    const span = freeSpan(text, p.quote, taken.filter((t) => t.role !== p.role).map((t) => t.span));
    if (!span) continue;
    taken.push({ span, role: p.role });
    kept.add(i);
  }
  return kept;
}

/**
 * Live run 8 (shop-contact-l1: "attach the file I attached (finorch-test-upload.png)"): the order named the owner's attached
 * file, and it was saved as a text value ("Used ... from your order as Attachment file"). A file is given as a file (its
 * session slot), never as a text value; saved as one, every name of that file holds a value of the user, so R2 hides the file
 * from the AI (file-slot-name.ts slotHoldsValue) and the run asks the owner for the file they already attached. Pure: true
 * when the quote is the file name of a file attached in this session (case and spaces ignored), or that name without its
 * extension.
 */
export function namesAttachedFile(quote: string, fileNames: readonly string[]): boolean {
  const k = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const q = k(quote);
  return !!q && fileNames.some((f) => { const n = k(f); return n === q || n.replace(/\.[a-z0-9]{1,5}$/, "") === q; });
}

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
      { purpose: zAiPurpose.enum.route, prompt: "order-propose", schema: zPropose, tool: proposeTool, ...modelOpt("route"), vars: { order: text } },
      { tx, userId: ctx.userId, sessionId: ctx.sessionId, runId: ctx.runId, ...(ctx.runTokenCap ? { runTokenCap: ctx.runTokenCap } : {}) },
    ));
  } catch (e) {
    if (e instanceof AiError) return [];
    throw e;
  }
  const held = new Map((await tx.select({ name: runValues.name, token: runValues.vaultToken, valid: runValues.valid }).from(runValues).where(eq(runValues.runId, ctx.runId))).map((r) => [r.name, r]));
  const attached = (await sessionFileNames(tx, ctx.sessionId)).map((f) => f.label);
  const cands: { name: string; label: string; quote: string; value: string; role: ValueRole }[] = [];
  const seen = new Set<string>();
  for (const p of out.values) {
    const label = p.label.replace(FROM_ORDER, "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (seen.has(p.name) || !label || !isSessionValueName(p.name) || isBuiltInValue(p.name) || deniedName(p.name, label)) continue;
    seen.add(p.name);
    const quote = withoutLabel(verifyQuote(text, p.quote), label);
    if (!quote || namesAttachedFile(quote, attached)) continue;
    const c = checkValue(p.name, quote);
    if ("error" in c) continue;
    // R2: a name that holds the value ("session.chinnu") would carry it into recipes and every later AI call: dropped.
    if (textHoldsValue(p.name.slice("session.".length), c.value)) continue;
    cands.push({ name: p.name, label, quote, value: c.value, role: p.role });
  }
  // One piece of the order is one value: a person never takes the message's place (keepProposals).
  const kept = keepProposals(text, cands);
  const saved: OrderFilled[] = [];
  for (const [i, p] of cands.entries()) {
    if (!kept.has(i)) continue;
    const h = held.get(p.name);
    if (h?.token && h.valid) continue; // never overwrite a value the run holds (the user's own typing wins)
    // A label that holds it ("chinnu") is replaced by the name's own words.
    const safe = textHoldsValue(p.label, p.value) ? labelOfName(p.name) : p.label;
    await putRunValue(tx, { userId: ctx.userId, runId: ctx.runId, name: p.name, value: p.value, source: "order", label: safe });
    saved.push({ name: p.name, label: safe, quote: p.quote, role: p.role });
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

/** The kind of a value name: its validator (`session.contact_email` -> email, `session.phone` -> mobile), else its last word. */
const kindOf = (name: string) => validatorOfName(name) ?? name.replace(/^session\./, "").split("_").at(-1) ?? "";

/**
 * Live run 5 (form-text-l3, msg-send-l3): "<form site> textbox Test User test.user@example.com submit". The chat keeps an email
 * only when the user claims it as theirs (D-rev10), so the order reached the run as "... [hidden email] ..." and the run had no
 * value of its own; the PROFILE email was typed in its place (the user's own address, not the one the order named; the form site
 * refused it). True when the order hid a value of the kind `name` takes: the run then asks for it and never types the
 * profile's. Names and the order's masked words only; never a value.
 */
export function orderHidKind(goal: string, name: string): boolean {
  const want = kindOf(name);
  if (!want) return false;
  if (hiddenValueNames(goal).some((h) => kindOf(h) === want)) return true;
  // D-order7: a value the order kept by its tag ("email [session.email]") is that name's; ANOTHER name of the same kind
  // (`session.contact_email`) is asked, never filled from the profile. The tag's own name is the value the user gave.
  return orderTaggedNames(goal).some((h) => h !== name && kindOf(h) === want);
}

/**
 * D-order8: an order that sends to a named person and gives that person's one email ("send hi to asha rao
 * asha.rao@example.com") keeps it for its run as ONE tag (`[session.email]`, typedValues). When the run then needs ANOTHER
 * name of the email kind (`session.recipient_email`, `session.contact_email`) that it does not hold, that name takes the
 * order's email: copied in code (vault to vault, this run only, never the profile, never shown to a model). Only when the
 * order tags exactly one email name and the run holds it as its own value. Returns true when the name was filled.
 */
export async function orderEmailAlias(tx: Tx, ctx: { userId: string; runId: string }, goal: string, name: string): Promise<boolean> {
  if (!isSessionValueName(name) || kindOf(name) !== "email" || isSecretName(name)) return false;
  const tags = orderTaggedNames(goal).filter((t) => kindOf(t) === "email");
  if (tags.length !== 1 || tags[0] === name) return false;
  const rows = (await runValueRows(tx, ctx.runId, { userId: ctx.userId, builtIns: false })).filter((r) => r.scope === "run");
  if (rows.some((r) => r.name === name && r.filled && r.valid)) return false;
  const from = rows.find((r) => r.name === tags[0] && r.filled && r.valid);
  if (!from) return false;
  const v = await readRunValueForTyping(tx, ctx.runId, from.name);
  if (!v || v.scope !== "run" || !v.valid) return false;
  await putRunValue(tx, { userId: ctx.userId, runId: ctx.runId, name, value: v.value, source: "you", label: labelOfName(name) });
  return true;
}

/**
 * Live run 11 (msg-send-l1, ask-order.ts orderMessageFor): the asked name takes the order's own value `from` by a code copy
 * (vault to vault, this run only, never the profile, never shown to a model). Only a run value that is filled and valid is
 * copied, and only into a name the run does not hold yet. Returns true when the name was filled.
 */
export async function copyOrderValue(tx: Tx, ctx: { userId: string; runId: string }, from: string, name: string): Promise<boolean> {
  if (!isSessionValueName(name) || isSecretName(name) || isSecretName(from) || from === name) return false;
  const rows = (await runValueRows(tx, ctx.runId, { userId: ctx.userId, builtIns: false })).filter((r) => r.scope === "run");
  if (rows.some((r) => r.name === name && r.filled && r.valid)) return false;
  if (!rows.some((r) => r.name === from && r.filled && r.valid)) return false;
  const v = await readRunValueForTyping(tx, ctx.runId, from);
  if (!v || v.scope !== "run" || !v.valid) return false;
  await putRunValue(tx, { userId: ctx.userId, runId: ctx.runId, name, value: v.value, source: "you", label: labelOfName(name) });
  return true;
}
