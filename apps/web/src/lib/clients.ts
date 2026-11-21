/**
 * Client profile definitions shared by server and browser code: field keys, groups, validators,
 * document keys and upload limits. No values and no vault access here (see clients-server.ts).
 */
import { z } from "zod";
import {
  type CanaryClient, type ClientFieldSpec, type ExtraFieldKey, EXTRA_FIELDS, PROMOTER_SLOTS, zEmail, zGstin, zIfsc, zMobile, zPan, zPin,
} from "@orchesh/shared";

/** Profile field keys = bind names without `client.` (packages/shared/src/canary.ts). */
export type FieldKey = Exclude<keyof CanaryClient, "ref">;
export type FieldGroup = "identity" | "contact" | "address" | "bank" | ClientFieldSpec["group"];

export interface FieldDef {
  label: string;
  group: FieldGroup;
  /** true = value lives in pii_vault (masked by default); false = client_fields.plain_value. */
  pii: boolean;
  schema: z.ZodType<string>;
  /** Applied before validation and storage. */
  normalise?: (v: string) => string;
  hint?: string;
}

const text = (label: string, max = 200) => z.string().min(1, `Enter ${label}.`).max(max, `${label} is too long.`);
const upper = (v: string) => v.toUpperCase();

// shortcut: Aadhaar checked by shape only (12 digits, not starting 0/1), no Verhoeff — upgrade: add zAadhaar with Verhoeff to packages/shared/src/validators.ts.
const zAadhaarShape = z.string().regex(/^[2-9][0-9]{11}$/, "invalid Aadhaar");
const digits = (v: string) => v.replace(/\s/g, "");
const CHECK: Record<NonNullable<ClientFieldSpec["check"]>, Pick<FieldDef, "schema" | "normalise" | "hint">> = {
  pan: { schema: zPan, normalise: upper, hint: "5 letters, 4 digits, 1 letter" },
  aadhaar: { schema: zAadhaarShape, normalise: digits, hint: "12 digits" },
  mobile: { schema: zMobile, normalise: digits, hint: "10 digits" },
  email: { schema: zEmail },
  pin: { schema: zPin, hint: "6 digits" },
  date: { schema: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date as YYYY-MM-DD."), hint: "YYYY-MM-DD" },
  din: { schema: z.string().regex(/^[0-9]{8}$/, "invalid DIN"), normalise: digits, hint: "8 digits" },
  hsn: { schema: z.string().regex(/^[0-9]{4,8}$/, "invalid HSN code"), normalise: digits, hint: "4 to 8 digits" },
};

/** Registration, promoter and signatory fields (packages/shared client-fields.ts). Options are matched exactly. */
function extraDef(spec: ClientFieldSpec): FieldDef {
  const base = { label: spec.label, group: spec.group, pii: spec.pii };
  if (spec.options) {
    const options = spec.options;
    return { ...base, schema: z.string().refine((v) => options.includes(v), `Use one of: ${options.join(", ")}.`), hint: options.join(" / ") };
  }
  return { ...base, schema: text(spec.label), ...(spec.check ? CHECK[spec.check] : {}) };
}
const EXTRA = Object.fromEntries(Object.entries(EXTRA_FIELDS).map(([k, spec]) => [k, extraDef(spec)])) as Record<ExtraFieldKey, FieldDef>;

export const FIELDS: Record<FieldKey, FieldDef> = {
  legal_name: { label: "Legal name", group: "identity", pii: true, schema: text("Legal name") },
  trade_name: { label: "Trade name", group: "identity", pii: true, schema: text("Trade name") },
  constitution: { label: "Constitution", group: "identity", pii: false, schema: text("Constitution", 100), hint: "For example Proprietorship, Partnership, Private Limited Company" },
  pan: { label: "PAN", group: "identity", pii: true, schema: zPan, normalise: upper, hint: "5 letters, 4 digits, 1 letter" },
  gstin: { label: "GSTIN", group: "identity", pii: true, schema: zGstin, normalise: upper, hint: "15 characters" },
  aadhaar: { label: "Aadhaar", group: "identity", pii: true, schema: zAadhaarShape, normalise: digits, hint: "12 digits" },
  mobile: { label: "Mobile", group: "contact", pii: true, schema: zMobile, normalise: (v) => v.replace(/\s/g, ""), hint: "10 digits" },
  email: { label: "Email", group: "contact", pii: true, schema: zEmail },
  "address.line1": { label: "Address line 1", group: "address", pii: true, schema: text("Address line 1") },
  "address.city": { label: "City", group: "address", pii: false, schema: text("City", 100) },
  "address.state": { label: "State", group: "address", pii: false, schema: text("State", 100) },
  "address.pin": { label: "PIN code", group: "address", pii: false, schema: zPin, hint: "6 digits" },
  "bank.account": { label: "Bank account number", group: "bank", pii: true, schema: z.string().regex(/^[0-9]{9,18}$/, "invalid account number"), normalise: (v) => v.replace(/\s/g, ""), hint: "9 to 18 digits" },
  "bank.ifsc": { label: "IFSC", group: "bank", pii: false, schema: zIfsc, normalise: upper, hint: "4 letters, then 0, then 6 letters or digits" },
  ...EXTRA,
};

export const FIELD_KEYS = Object.keys(FIELDS) as [FieldKey, ...FieldKey[]];
export const zFieldKey = z.enum(FIELD_KEYS);

export const GROUPS: { id: FieldGroup; label: string }[] = [
  { id: "identity", label: "Identity" },
  { id: "contact", label: "Contact" },
  { id: "address", label: "Address" },
  { id: "bank", label: "Bank" },
  { id: "registration", label: "Registration details" },
  ...Array.from({ length: PROMOTER_SLOTS }, (_, i) => ({ id: `promoter${i + 1}` as FieldGroup, label: `Promoter / partner ${i + 1}` })),
  { id: "signatory", label: "Authorized signatory" },
];

export const bindName = (key: FieldKey) => `client.${key}`;

// shortcut: client kinds listed here, not in enums.ts (clients.kind is a text column) — upgrade: add `clientKind` to packages/shared/src/enums.ts and a pg enum.
export const CLIENT_KINDS = ["proprietor", "partnership", "company", "llp", "other"] as const;
export const KIND_LABEL: Record<(typeof CLIENT_KINDS)[number], string> = {
  proprietor: "Proprietor",
  partnership: "Partnership",
  company: "Company",
  llp: "LLP",
  other: "Other",
};
export const kindLabel = (k: string) => KIND_LABEL[k as keyof typeof KIND_LABEL] ?? k;

/** Document keys a skill can bind for upload (`file: docs.pan_card`). */
export const DOC_KEYS = {
  "docs.pan_card": "PAN card",
  "docs.aadhaar_card": "Aadhaar card",
  "docs.photo": "Photo",
  "docs.address_proof": "Address proof",
  "docs.bank_proof": "Bank proof (cancelled cheque or statement)",
  "docs.constitution_proof": "Constitution proof (deed or certificate)",
  "docs.authorisation": "Authorisation letter",
} as const;
export type DocKey = keyof typeof DOC_KEYS;
export const zDocKey = z.enum(Object.keys(DOC_KEYS) as [DocKey, ...DocKey[]]);

export const DOC_MIME = ["application/pdf", "image/jpeg", "image/png"] as const;
export const DOC_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Masked form of a value: dots plus the last 4 characters (last 2 for short values, none for very short).
 * Computed on the server; the full value never goes to the browser unless one field is revealed.
 */
export function mask(value: string): string {
  const keep = value.length >= 10 ? 4 : value.length >= 6 ? 2 : 0;
  return "•".repeat(Math.min(value.length - keep, 8)) + value.slice(value.length - keep);
}
