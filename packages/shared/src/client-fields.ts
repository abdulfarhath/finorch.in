/**
 * Synthetic business profile keys beyond the 14 business keys of `CanaryClient`: registration details, up to
 * PROMOTER_SLOTS promoters / partners / directors, and the authorized signatory. The seed turns each key into a
 * session value name (`promoter2.pan` -> `session.promoter2_pan`). Structure only: labels, groups, checks. Never a
 * value (R2). Read by the canary data (seed demo session) and the simulator.
 */

/** Promoter rows the canary profiles (and the REG-01 seed recipe) hold. */
// shortcut: 3 promoter / partner slots in the profile and the recipe; the portal takes up to 10 — upgrade: more slots, or a repeat construct in the recipe schema
export const PROMOTER_SLOTS = 3;

export type FieldCheck = "pan" | "aadhaar" | "mobile" | "email" | "pin" | "date" | "din" | "hsn";
export interface ClientFieldSpec {
  label: string;
  group: "registration" | "promoter1" | "promoter2" | "promoter3" | "signatory";
  /** true = personal data (the leak scanner looks for it). Every session value is encrypted in pii_vault either way. */
  pii: boolean;
  check?: FieldCheck;
  /** Allowed values, exactly as the portal shows them (recipe `when` conditions compare against these). */
  options?: readonly string[];
}

export const GENDERS = ["Male", "Female", "Others"] as const;

const PERSON = {
  first_name: { label: "first name", pii: true },
  last_name: { label: "last name", pii: true },
  father_first_name: { label: "father's first name", pii: true },
  dob: { label: "date of birth", pii: true, check: "date" },
  gender: { label: "gender", pii: true, options: GENDERS },
  designation: { label: "designation / status", pii: false },
  din: { label: "DIN (directors)", pii: true, check: "din" },
  pan: { label: "PAN", pii: true, check: "pan" },
  aadhaar: { label: "Aadhaar", pii: true, check: "aadhaar" },
  mobile: { label: "mobile", pii: true, check: "mobile" },
  email: { label: "email", pii: true, check: "email" },
  "address.line1": { label: "residence: building / flat", pii: true },
  "address.city": { label: "residence: city", pii: false },
  "address.state": { label: "residence: state", pii: false },
  "address.pin": { label: "residence: PIN code", pii: false, check: "pin" },
} as const satisfies Record<string, Omit<ClientFieldSpec, "group">>;

const SIGNATORY = {
  first_name: PERSON.first_name,
  last_name: PERSON.last_name,
  full_name: { label: "full name (verification)", pii: true },
  father_first_name: PERSON.father_first_name,
  dob: PERSON.dob,
  gender: PERSON.gender,
  designation: PERSON.designation,
  pan: PERSON.pan,
  aadhaar: PERSON.aadhaar,
  mobile: PERSON.mobile,
  email: PERSON.email,
  proof_type: { label: "proof of appointment", pii: false },
} as const satisfies Record<string, Omit<ClientFieldSpec, "group">>;

const REGISTRATION = {
  applicant_type: { label: "Applicant type (I am a)", pii: false },
  promoter_count: { label: "Number of promoters / partners", pii: false, options: ["1", "2", "3"] },
  "business.composition": { label: "Opts for composition", pii: false, options: ["Yes", "No"] },
  "business.commencement": { label: "Date of commencement", pii: false, check: "date" },
  "business.liability_date": { label: "Date liability arises", pii: false, check: "date" },
  "business.reason": { label: "Reason to register", pii: false },
  "place.possession": { label: "Possession of premises", pii: false },
  "place.proof_type": { label: "Proof of place of business", pii: false },
  "place.activity": { label: "Activity at the premises", pii: false },
  "bank.type": { label: "Bank account type", pii: false },
  "bank.proof_type": { label: "Proof of bank account", pii: false },
  "goods.hsn": { label: "HSN code", pii: false, check: "hsn" },
} as const satisfies Record<string, Omit<ClientFieldSpec, "group">>;

type Slot = 1 | 2 | 3;
export type PersonKey = keyof typeof PERSON;
export type SignatoryKey = keyof typeof SIGNATORY;
export type ExtraFieldKey = keyof typeof REGISTRATION | `promoter${Slot}.${PersonKey}` | `signatory.${SignatoryKey}`;

const SLOTS = Array.from({ length: PROMOTER_SLOTS }, (_, i) => (i + 1) as Slot);

/** Every extra profile key with its spec, in profile-page order. */
export const EXTRA_FIELDS = Object.fromEntries([
  ...Object.entries(REGISTRATION).map(([k, s]) => [k, { ...s, group: "registration" }]),
  ...SLOTS.flatMap((n) => Object.entries(PERSON).map(([k, s]) => [`promoter${n}.${k}`, { ...s, label: `Promoter ${n} ${s.label}`, group: `promoter${n}` }])),
  ...Object.entries(SIGNATORY).map(([k, s]) => [`signatory.${k}`, { ...s, label: `Signatory ${s.label}`, group: "signatory" }]),
]) as Record<ExtraFieldKey, ClientFieldSpec>;

export const EXTRA_FIELD_KEYS = Object.keys(EXTRA_FIELDS) as ExtraFieldKey[];
