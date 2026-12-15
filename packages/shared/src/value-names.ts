/**
 * v3 value names (DATA_MODEL §4): the AI names `session.<snake_case>` for values and `file.<snake_case>` for
 * uploads; code types or uploads the real thing. Names only, never values.
 */
import { z } from "zod";
import { FIELD_VALIDATORS, type FieldValidator } from "./skill-files.ts";

export const SESSION_VALUE_RE = /^session\.[a-z][a-z0-9_]{0,59}$/;
export const SESSION_FILE_RE = /^file\.[a-z][a-z0-9_]{0,59}$/;
export const zSessionFileName = z.string().regex(SESSION_FILE_RE, "file name must be file.<snake_case>");

export const isSessionValueName = (n: string) => SESSION_VALUE_RE.test(n);
export const isSessionFileName = (n: string) => SESSION_FILE_RE.test(n);

/** "session.legal_name" -> "Legal name". */
/** Lower-case letters and digits as words. */
const wordsOf = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * R2: does `text` (a value name or a label) hold the words of `value`, in order and next to each other? A name or label
 * that does would carry the value into step names, field maps and recipes. "session.chinnu" holds "chinnu".
 */
export function textHoldsValue(text: string, value: string): boolean {
  const v = wordsOf(value);
  const t = wordsOf(text);
  if (!v.length) return false;
  for (let i = 0; i + v.length <= t.length; i++) if (v.every((w, j) => t[i + j] === w)) return true;
  // A multi-word value ("chinnu kumar"): any of its words of 3+ characters in the text holds a part of the value.
  if (v.length > 1) { const ts = new Set(t); if (v.some((w) => w.length >= 3 && ts.has(w))) return true; }
  return false;
}

export function labelOfName(name: string): string {
  const k = name.replace(/^(session|file)\./, "").replace(/_/g, " ");
  return k.charAt(0).toUpperCase() + k.slice(1);
}

/** Last words that mean the same validator (FX4.5: the missing_data types `pincode`, `phone`). */
const VALIDATOR_ALIAS: Record<string, FieldValidator> = { dob: "date", pincode: "pin", phone: "mobile" };

/**
 * The validator a value name implies by its last word (`session.pan`, `session.promoter_pan` -> pan).
 * A numeric suffix is skipped (`session.pan_2` -> pan: a second PAN found in a file).
 */
export function validatorOfName(name: string): FieldValidator | undefined {
  const words = name.replace(/^session\./, "").split("_");
  while (words.length > 1 && /^[0-9]+$/.test(words.at(-1)!)) words.pop();
  const last = words.at(-1) ?? "";
  if (Object.hasOwn(VALIDATOR_ALIAS, last)) return VALIDATOR_ALIAS[last];
  return Object.hasOwn(FIELD_VALIDATORS, last) ? (last as FieldValidator) : undefined;
}

/**
 * M12 J4 (D-cc1): a SECRET value: a password the code types into a password field at a login gate. Its value is
 * never decrypted into a prompt, a log, an ai_usage row, a card, a memory or the brain's context; only into the
 * extension's `secret_fill` frame. The AI never sees the name either (it is left out of every name list).
 */
const SECRET_RE = /^session\.([a-z0-9_]*_)?(password|passcode|passwd|pwd)(_[a-z0-9_]+)?$/;
export const isSecretName = (n: string) => SESSION_VALUE_RE.test(n) && SECRET_RE.test(n);

/** The secret's name for one site ("services.gst.gov.in" -> `session.password_services_gst_gov_in`), max 60 chars. */
export function secretNameFor(host: string | null | undefined): string {
  const key = (host ?? "").toLowerCase().replace(/:\d+$/, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return key ? `session.password_${key}`.slice(0, 68).replace(/_+$/, "") : "session.password";
}

/**
 * D-stop (Settings › Saved logins): the user name saved for one site ("services.gst.gov.in" -> `session.username_services_gst_gov_in`),
 * max 60 chars after the prefix. Code types it where the AI named `session.username` on that site's login page (else the profile's
 * one `session.username`). Not a secret: the AI may see the name, never the value.
 */
export function usernameNameFor(host: string | null | undefined): string {
  const key = (host ?? "").toLowerCase().replace(/:\d+$/, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return key ? `session.username_${key}`.slice(0, 68).replace(/_+$/, "") : "session.username";
}

// ── CORE2-1b: which values belong to the user's profile (everything else belongs to the order) ──

/**
 * Words of a value name that mark free text for ONE task (a search term, a chat contact, a message). A name with one
 * of these as a whole word is never a profile fact (`session.contact_mobile`, `session.recipient_email`). Same list as
 * migration 0021's filter and 0022's `orchesh_is_profile_fact` (tests check both).
 */
export const TASK_WORDS = [
  "search", "query", "keyword", "keywords", "term", "terms", "message", "messages", "msg", "text", "texts", "note",
  "notes", "comment", "comments", "contact", "contacts", "recipient", "recipients", "to", "subject", "body", "chat",
  "chats", "reply",
] as const;

/**
 * Last words (one or more) of a profile fact's name: ids, contact details and identity words of the user or firm
 * (`session.pan`, `session.promoter1_pan`, `session.signatory_first_name`). A one-word key that is generic on its own
 * (`name`, `city`) is in PROFILE_FACT_KEYS instead, so `session.song_name` is NOT a profile fact.
 */
export const PROFILE_FACT_SUFFIXES = [
  "pan", "gstin", "tan", "cin", "din", "aadhaar", "email", "mobile", "phone", "ifsc", "pin", "pincode", "dob",
  "first_name", "last_name", "middle_name", "full_name", "legal_name", "trade_name", "company_name", "business_name",
  "firm_name", "father_name", "father_first_name", "mother_name", "date_of_birth", "birth_date", "gender", "designation",
  "user_name", "username", "login_id", "account_number", "bank_name", "incorporation_date", "commencement_date",
] as const;

/** Whole keys that are profile facts only as the whole name (`session.name`, not `session.song_name`). */
export const PROFILE_FACT_KEYS = ["name", "city", "state", "district", "nationality", "occupation"] as const;

const TASK_WORD_SET = new Set<string>(TASK_WORDS);
const FACT_KEYS = new Set<string>(PROFILE_FACT_KEYS);

/**
 * CORE2-1b (D-core2-1b1): is `name` (`session.x` or `profile.x`) a long-lived fact of the user (PAN, GSTIN, name,
 * address, ...) that may go to the profile without a run? Everything else is a task input and belongs to an order: its
 * run, or the chat's next run. The default is "the order's": an unknown name is asked again next time, which is safe;
 * the other default leaked one order's words ("husn song") into every later order. Names only, never a value.
 */
export function isProfileFactName(name: string): boolean {
  if (!/^(session|profile)\./.test(name)) return false;
  const key = name.replace(/^(session|profile)\./, "").replace(/(_[0-9]+)+$/, "");
  if (!/^[a-z][a-z0-9_]*$/.test(key)) return false;
  const words = key.split("_");
  if (words.some((w) => TASK_WORD_SET.has(w))) return false;
  if (FACT_KEYS.has(key) || words.includes("address")) return true;
  return PROFILE_FACT_SUFFIXES.some((s) => key === s || key.endsWith(`_${s}`));
}

/** The key of a value name without its `session.` / `profile.` prefix and a numeric suffix (`session.pan_2` -> `pan`). */
const factKeyOf = (name: string) => name.replace(/^(session|profile)\./, "").replace(/(_[0-9]+)+$/, "");

/**
 * Shortcut 288: what the user's saved recipes declare per value name (`fact` of each format 4 param, keyed by the
 * param name = the name without `session.`): true = a fact about the user, false = a task input. Built by
 * `mergeFactFlags` from every recipe that declares the param.
 */
export type FactFlags = ReadonlyMap<string, boolean>;

/** One recipe's params added to `into`. Two recipes that disagree: the task input wins (asked per order is the safe side). */
export function mergeFactFlags(into: Map<string, boolean>, params: readonly { name: string; fact?: boolean }[] | undefined): void {
  for (const p of params ?? []) {
    if (p.fact === undefined) continue;
    into.set(p.name, (into.get(p.name) ?? true) && p.fact);
  }
}

/**
 * Shortcut 288: is `name` a long-lived fact of the user? The flag a recipe declares for the param comes first (set at
 * learning time, so `session.director_name` can be a fact and `session.song_name` is not); only a name no recipe
 * declares falls back to the word list (`isProfileFactName`). Names only, never a value.
 */
export function isProfileFact(name: string, declared?: FactFlags): boolean {
  if (!/^(session|profile)\./.test(name)) return false;
  // A password never goes to the profile, whatever a recipe declares (an imported or hand-edited recipe can say `fact`).
  if (isSecretName(name.replace(/^profile\./, "session."))) return false;
  const flag = declared?.get(name.replace(/^(session|profile)\./, "")) ?? declared?.get(factKeyOf(name));
  return flag ?? isProfileFactName(name);
}
