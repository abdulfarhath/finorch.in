/**
 * FIND layer 1: an order as a TEMPLATE. Every value of the order is replaced by its name ("msg chinnu hi" with the
 * values contact=chinnu and message=hi becomes "msg {contact} {message}"). Pure. Code verifies that no value is left
 * (`templateIsClean`); a template that fails is never stored (R2: a value never reaches a table that is read by a prompt).
 */
import { textHoldsValue } from "@orchesh/shared";
import { words } from "./text";

export const TEMPLATE_MAX_CHARS = 200;
export const TEMPLATE_MAX_TOKENS = 24;
/** A template needs this many literal words (a template that is only slots matches every order). */
export const MIN_LITERALS = 1;

export type OrderValue = { /** The value's name: `session.contact`. */ name: string; /** The value as the order wrote it. */ quote: string };

const SLOT = /^\{[a-z][a-z0-9_]{0,40}\}$/;
export const isSlot = (t: string) => SLOT.test(t);
const slotOf = (name: string) => `{${name.replace(/^(session|profile)\./, "").toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 40)}}`;

/** The order's words with each value's words replaced by one slot token. Longest values first; a value is used once per place. */
export function toTokens(order: string, values: readonly OrderValue[]): string[] {
  let toks = words(order.replace(/[{}]/g, " "));
  const sorted = [...values].sort((a, b) => words(b.quote).length - words(a.quote).length);
  const used = new Map<string, number>();
  for (const v of sorted) {
    const q = words(v.quote.replace(/[{}]/g, " "));
    if (!q.length) continue;
    let slot = slotOf(v.name);
    const k = (used.get(slot) ?? 0) + 1;
    used.set(slot, k);
    if (k > 1) slot = `${slot.slice(0, -1)}_${k}}`;
    const out: string[] = [];
    let hit = false;
    for (let i = 0; i < toks.length;) {
      if (!hit && q.every((w, j) => toks[i + j] === w)) { out.push(slot); i += q.length; hit = true; } else out.push(toks[i++]!);
    }
    toks = out;
  }
  return toks;
}

export const literalsOf = (tokens: readonly string[]) => tokens.filter((t) => !isSlot(t));

/**
 * The checked template text, or null. Refused when: no value was found in the order and some value exists (the order
 * keeps its value), a value (as the order wrote it, or any of `held`) is still in the literal words or in a slot name,
 * the template is too long, or it has no literal word.
 */
export function buildTemplate(order: string, values: readonly OrderValue[], held: readonly string[] = []): string | null {
  const toks = toTokens(order, values);
  const text = toks.join(" ");
  if (!toks.length || toks.length > TEMPLATE_MAX_TOKENS || text.length > TEMPLATE_MAX_CHARS) return null;
  if (literalsOf(toks).length < MIN_LITERALS) return null;
  return templateIsClean(text, [...values.map((v) => v.quote), ...held]) ? text : null;
}

/** R2 check: none of `values` is in the template's literal words, and none is in a slot name. */
export function templateIsClean(template: string, values: readonly string[]): boolean {
  const toks = template.split(" ");
  // A long number or an id-like word (PAN, GSTIN, phone, account) in the literal text is a value, whatever the run held.
  if (literalsOf(toks).some((t) => /\d{4,}/.test(t) || (/\d/.test(t) && /\p{L}/u.test(t) && t.length >= 6))) return false;
  const lit = literalsOf(toks).join(" ");
  const names = toks.filter(isSlot).map((s) => s.slice(1, -1).replace(/_/g, " "));
  for (const v of values) {
    if (!words(v).length) continue;
    if (textHoldsValue(lit, v)) return false;
    if (names.some((n) => textHoldsValue(n, v))) return false;
  }
  return true;
}

/** Does `order` fit the template exactly: its literal words in place, every slot holding one word or more? */
export function matchesExactly(template: string, order: string): boolean {
  const toks = template.split(" ").filter(Boolean);
  if (literalsOf(toks).length < MIN_LITERALS) return false;
  const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^${toks.map((t) => (isSlot(t) ? "(.+?)" : esc(t))).join(" ")}$`, "u");
  return re.test(words(order.replace(/[{}]/g, " ")).join(" "));
}
