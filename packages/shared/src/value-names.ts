/**
 * v3 value names (DATA_MODEL §4): the AI names `session.<snake_case>` for values and `file.<snake_case>` for
 * uploads; code types or uploads the real thing. Names only, never values.
 */
import { z } from "zod";
import { FIELD_VALIDATORS, type FieldValidator } from "./skill-files.ts";

export const SESSION_VALUE_RE = /^session\.[a-z][a-z0-9_]{0,59}$/;
export const SESSION_FILE_RE = /^file\.[a-z][a-z0-9_]{0,59}$/;
export const zSessionValueName = z.string().regex(SESSION_VALUE_RE, "value name must be session.<snake_case>");
export const zSessionFileName = z.string().regex(SESSION_FILE_RE, "file name must be file.<snake_case>");

export const isSessionValueName = (n: string) => SESSION_VALUE_RE.test(n);
export const isSessionFileName = (n: string) => SESSION_FILE_RE.test(n);

/** "session.legal_name" -> "Legal name". */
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
