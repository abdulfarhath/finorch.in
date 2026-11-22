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

/** The validator a value name implies by its last word (`session.pan`, `session.promoter_pan` -> pan). */
export function validatorOfName(name: string): FieldValidator | undefined {
  const last = name.replace(/^session\./, "").split("_").pop() ?? "";
  if (last === "dob") return "date";
  return Object.hasOwn(FIELD_VALIDATORS, last) ? (last as FieldValidator) : undefined;
}
