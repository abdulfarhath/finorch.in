/**
 * CANARY values — every fake personal value used anywhere in Orchesh (seed, simulator, evals).
 * None of these are real. They pass format checks (PAN shape, GSTIN checksum, Aadhaar Verhoeff)
 * so validators accept them. Any of them appearing in an AI request, log or blob is a leak.
 */
import { EXTRA_FIELDS, EXTRA_FIELD_KEYS, GENDERS, PROMOTER_SLOTS, type ExtraFieldKey } from "./client-fields.ts";
import { gstinCheckChar } from "./validators.ts";

export const CANARY = {
  CANARY_NAME_1: "CANARY ONE TRADERS",
  CANARY_NAME_2: "CANARY TWO INDUSTRIES PRIVATE LIMITED",
  CANARY_NAME_3: "CANARY THREE ASSOCIATES",
  CANARY_NAME_4: "CANARY FOUR STORES",
  CANARY_NAME_5: "CANARY FIVE SOLUTIONS PRIVATE LIMITED",
  CANARY_PAN_1: "ZZXPQ0001Z",
  CANARY_PAN_2: "ZZXCQ0002Z",
  CANARY_PAN_3: "ZZXFQ0003Z",
  CANARY_PAN_4: "ZZXPQ0004Z",
  CANARY_PAN_5: "ZZXCQ0005Z",
  CANARY_GSTIN_1: "29ZZXPQ0001Z1ZG",
  CANARY_GSTIN_2: "27ZZXCQ0002Z1ZA",
  CANARY_GSTIN_3: "33ZZXFQ0003Z1ZA",
  CANARY_GSTIN_4: "07ZZXPQ0004Z1ZJ",
  CANARY_GSTIN_5: "36ZZXCQ0005Z1Z8",
  CANARY_AADHAAR_1: "999900000019",
  CANARY_AADHAAR_2: "999900000027",
  CANARY_AADHAAR_3: "999900000038",
  CANARY_AADHAAR_4: "999900000044",
  CANARY_AADHAAR_5: "999900000056",
  CANARY_MOBILE_1: "9999900001",
  CANARY_MOBILE_2: "9999900002",
  CANARY_MOBILE_3: "9999900003",
  CANARY_MOBILE_4: "9999900004",
  CANARY_MOBILE_5: "9999900005",
  CANARY_EMAIL_1: "canary1@example.invalid",
  CANARY_EMAIL_2: "canary2@example.invalid",
  CANARY_EMAIL_3: "canary3@example.invalid",
  CANARY_EMAIL_4: "canary4@example.invalid",
  CANARY_EMAIL_5: "canary5@example.invalid",
  CANARY_ACCOUNT_1: "99990000000001",
  CANARY_ACCOUNT_2: "99990000000002",
  CANARY_ACCOUNT_3: "99990000000003",
  CANARY_ACCOUNT_4: "99990000000004",
  CANARY_ACCOUNT_5: "99990000000005",
  CANARY_STREET_1: "1 Canary Lane",
  CANARY_STREET_2: "2 Canary Lane",
  CANARY_STREET_3: "3 Canary Lane",
  CANARY_STREET_4: "4 Canary Lane",
  CANARY_STREET_5: "5 Canary Lane",
  CANARY_DEMO_USER_EMAIL: "demo@example.invalid",
} as const;

export type CanaryId = keyof typeof CANARY;

/**
 * Profile shape of one synthetic client. Keys are bind names without the `client.` prefix. The 14 business keys
 * are always set; the extra keys (client-fields.ts) are set where they apply (promoter 2 and 3, DIN for directors).
 */
export interface CanaryClient extends Partial<Record<ExtraFieldKey, string>> {
  ref: string;
  legal_name: string;
  trade_name: string;
  constitution: string;
  pan: string;
  gstin: string;
  aadhaar: string;
  mobile: string;
  email: string;
  "address.line1": string;
  "address.city": string;
  "address.state": string;
  "address.pin": string;
  "bank.account": string;
  "bank.ifsc": string;
}

const CITY = [
  ["Bengaluru", "Karnataka", "560001"],
  ["Mumbai", "Maharashtra", "400001"],
  ["Chennai", "Tamil Nadu", "600001"],
  ["New Delhi", "Delhi", "110001"],
  ["Hyderabad", "Telangana", "500001"],
] as const;
const CONSTITUTION = ["Proprietorship", "Private Limited Company", "Partnership", "Proprietorship", "Private Limited Company"];

// ── Registration details, promoters and signatory (extra profile keys, client-fields.ts) ──
// Synthetic only. Person values follow the business pattern: ZZXP PAN, 9999 Aadhaar / mobile ranges,
// example.invalid email, CANARY names. Every personal one joins CANARY_VALUES below.

const COMPANY = new Set(["Private Limited Company", "Public Limited Company", "Limited Liability Partnership"]);
const PEOPLE: Record<string, number> = { Proprietorship: 1, Partnership: 3, "Limited Liability Partnership": 2, "Private Limited Company": 2 };
const DESIGNATION: Record<string, string> = {
  Proprietorship: "Proprietor", Partnership: "Partner", "Limited Liability Partnership": "Designated Partner", "Private Limited Company": "Director",
};
const POSSESSION = ["Own", "Rented", "Leased"] as const;
const ACTIVITY = ["Office / Sale Office", "Retail Business", "Wholesale Business", "Supplier of Services", "Factory / Manufacturing"];
const BANK_PROOF = ["Cancelled Cheque", "Bank Statement", "Bank Passbook (first page)"];
const HSN = ["8471", "6109", "3004", "9403", "8517"];
const SLOT_LETTER = ["A", "B", "C"];

/** Adds the extra profile keys of client `i` (1..20) to its business keys. */
function withPeople(i: number, c: CanaryClient): CanaryClient {
  const count = PEOPLE[c.constitution] ?? 1;
  const n3 = String(i).padStart(3, "0");
  const out: CanaryClient = {
    ...c,
    applicant_type: "Taxpayer",
    promoter_count: String(count),
    "business.composition": c.constitution === "Proprietorship" ? "Yes" : "No",
    "business.commencement": `2024-${String((i % 9) + 1).padStart(2, "0")}-01`,
    "business.liability_date": `2024-${String((i % 9) + 1).padStart(2, "0")}-15`,
    "business.reason": i % 2 ? "Voluntary Basis" : "Crossing the Threshold",
    "place.possession": POSSESSION[i % 3]!,
    "place.proof_type": POSSESSION[i % 3] === "Own" ? "Electricity Bill" : "Rent / Lease Agreement",
    "place.activity": ACTIVITY[i % ACTIVITY.length]!,
    "bank.type": "Current",
    "bank.proof_type": BANK_PROOF[i % 3]!,
    "goods.hsn": HSN[i % HSN.length]!,
  };
  for (let k = 1; k <= Math.min(count, PROMOTER_SLOTS); k++) {
    const L = SLOT_LETTER[k - 1]!;
    // A proprietor is the business: same PAN, Aadhaar, mobile and email.
    const own = count === 1;
    const p = {
      first_name: `CANARYFIRST${i}${L}`,
      last_name: `CANARYLAST${i}${L}`,
      father_first_name: `CANARYFATHER${i}${L}`,
      dob: `19${60 + (i % 30)}-${String(k).padStart(2, "0")}-${String(10 + (i % 18)).padStart(2, "0")}`,
      gender: GENDERS[(i + k) % GENDERS.length]!,
      designation: k === 1 && c.constitution === "Partnership" ? "Managing Partner" : DESIGNATION[c.constitution] ?? "Proprietor",
      ...(COMPANY.has(c.constitution) ? { din: `99${n3}${k}00` } : {}),
      pan: own ? c.pan : `ZZXP${L}${String(i).padStart(4, "0")}Z`,
      aadhaar: own ? c.aadhaar : `99991${n3}${k}000`,
      mobile: own ? c.mobile : `99998${n3}${k}0`,
      email: own ? c.email : `canary${i}.p${k}@example.invalid`,
      "address.line1": `${i}${L} Canary Residency`,
      "address.city": c["address.city"],
      "address.state": c["address.state"],
      "address.pin": c["address.pin"],
    };
    for (const [key, v] of Object.entries(p)) out[`promoter${k}.${key}` as ExtraFieldKey] = v;
    if (k === 1) {
      // The authorized signatory is promoter 1 (the proprietor, managing partner or first director).
      for (const key of ["first_name", "last_name", "father_first_name", "dob", "gender", "designation", "pan", "aadhaar", "mobile", "email"] as const)
        out[`signatory.${key}`] = p[key];
      out["signatory.full_name"] = `${p.first_name} ${p.last_name}`;
      out["signatory.proof_type"] = COMPANY.has(c.constitution) ? "Copy of resolution passed by BoD / Managing Committee" : "Letter of Authorisation";
    }
  }
  return out;
}

/** Extra keys that hold personal data (client-fields.ts `pii`): the leak scanner looks for their values. */
const personalValues = (c: CanaryClient) =>
  EXTRA_FIELD_KEYS.filter((k) => /^(promoter\d|signatory)\./.test(k) && !/\.(gender|designation|proof_type|address\.(city|state|pin))$/.test(k))
    .flatMap((k) => (c[k] === undefined ? [] : [c[k]!]));

export const CANARY_CLIENTS: CanaryClient[] = ([1, 2, 3, 4, 5] as const).map((i) => {
  const [city, state, pin] = CITY[i - 1]!;
  return withPeople(i, {
    ref: `canary${i}`,
    legal_name: CANARY[`CANARY_NAME_${i}`],
    trade_name: CANARY[`CANARY_NAME_${i}`],
    constitution: CONSTITUTION[i - 1]!,
    pan: CANARY[`CANARY_PAN_${i}`],
    gstin: CANARY[`CANARY_GSTIN_${i}`],
    aadhaar: CANARY[`CANARY_AADHAAR_${i}`],
    mobile: CANARY[`CANARY_MOBILE_${i}`],
    email: CANARY[`CANARY_EMAIL_${i}`],
    "address.line1": CANARY[`CANARY_STREET_${i}`],
    "address.city": city,
    "address.state": state,
    "address.pin": pin,
    "bank.account": CANARY[`CANARY_ACCOUNT_${i}`],
    "bank.ifsc": `ZZZZ000000${i}`,
  });
});

/** Business keys kept as plain values (not personal data). Every other business key goes to the vault. */
const PLAIN_BASE = new Set<string>(["constitution", "address.city", "address.state", "address.pin", "bank.ifsc"]);
/** true = the profile key's value is not personal data and is stored as client_fields.plain_value (seed, reseed). */
export const isPlainField = (key: string) =>
  PLAIN_BASE.has(key) || (Object.hasOwn(EXTRA_FIELDS, key) && !EXTRA_FIELDS[key as ExtraFieldKey].pii);

/** Every canary string — the leak scanner searches for these. */
export const CANARY_VALUES: readonly string[] = Object.values(CANARY);

// ── Canary clients 6–20: simulator pre-fill only (docs/08 §2: 20 profiles) ──
// Not in CANARY_CLIENTS: the DB seed and the stored REG-01 skill use clients 1–5 only.

/** [number word, constitution, name suffix, PAN entity letter, city, state, GST state code, PIN] */
const SIM_ROWS = [
  ["SIX", "Limited Liability Partnership", "LLP", "F", "Ahmedabad", "Gujarat", "24", "380001"],
  ["SEVEN", "Partnership", "ASSOCIATES", "F", "Kolkata", "West Bengal", "19", "700001"],
  ["EIGHT", "Proprietorship", "TRADERS", "P", "Jaipur", "Rajasthan", "08", "302001"],
  ["NINE", "Private Limited Company", "PRIVATE LIMITED", "C", "Lucknow", "Uttar Pradesh", "09", "226001"],
  ["TEN", "Limited Liability Partnership", "LLP", "F", "Kochi", "Kerala", "32", "682001"],
  ["ELEVEN", "Partnership", "ASSOCIATES", "F", "Bhopal", "Madhya Pradesh", "23", "462001"],
  ["TWELVE", "Proprietorship", "TRADERS", "P", "Patna", "Bihar", "10", "800001"],
  ["THIRTEEN", "Private Limited Company", "PRIVATE LIMITED", "C", "Chandigarh", "Chandigarh", "04", "160001"],
  ["FOURTEEN", "Limited Liability Partnership", "LLP", "F", "Guwahati", "Assam", "18", "781001"],
  ["FIFTEEN", "Partnership", "ASSOCIATES", "F", "Bhubaneswar", "Odisha", "21", "751001"],
  ["SIXTEEN", "Proprietorship", "TRADERS", "P", "Panaji", "Goa", "30", "403001"],
  ["SEVENTEEN", "Private Limited Company", "PRIVATE LIMITED", "C", "Dehradun", "Uttarakhand", "05", "248001"],
  ["EIGHTEEN", "Limited Liability Partnership", "LLP", "F", "Ranchi", "Jharkhand", "20", "834001"],
  ["NINETEEN", "Partnership", "ASSOCIATES", "F", "Visakhapatnam", "Andhra Pradesh", "37", "530001"],
  ["TWENTY", "Proprietorship", "TRADERS", "P", "Puducherry", "Puducherry", "34", "605001"],
] as const;

/**
 * Canary clients 6–20, same value pattern as 1–5: ZZX PAN, 9999 Aadhaar / mobile / account ranges,
 * example.invalid email. GSTIN check character is valid (zGstin accepts it); the Aadhaar last digit
 * (`i % 10`) fails Verhoeff for every one of them.
 */
export const CANARY_SIM_CLIENTS: CanaryClient[] = SIM_ROWS.map(([word, constitution, suffix, entity, city, state, code, pin], k) => {
  const i = k + 6;
  const n = String(i).padStart(4, "0");
  const pan = `ZZX${entity}Q${n}Z`;
  const first14 = `${code}${pan}1Z`;
  const name = `CANARY ${word} ${suffix}`;
  return withPeople(i, {
    ref: `canary${i}`,
    legal_name: name,
    trade_name: name,
    constitution,
    pan,
    gstin: first14 + gstinCheckChar(first14),
    aadhaar: `9999000${n}${i % 10}`,
    mobile: `999990${n}`,
    email: `canary${i}@example.invalid`,
    "address.line1": `${i} Canary Lane`,
    "address.city": city,
    "address.state": state,
    "address.pin": pin,
    "bank.account": `9999000000${n}`,
    "bank.ifsc": `ZZZZ0${String(i).padStart(6, "0")}`,
  });
});

// The leak scanner (packages/ai-proxy scan.ts) reads CANARY_VALUES, so the values of clients 6–20 join it here.
(CANARY_VALUES as string[]).push(...CANARY_SIM_CLIENTS.flatMap((c) =>
  [c.legal_name, c.pan, c.gstin, c.aadhaar, c.mobile, c.email, c["address.line1"], c["bank.account"]]));
// Person values of all 20 clients (names, DOB, DIN, person PAN / Aadhaar / mobile / email, residence).
(CANARY_VALUES as string[]).push(...new Set([...CANARY_CLIENTS, ...CANARY_SIM_CLIENTS].flatMap(personalValues).filter((v) => !CANARY_VALUES.includes(v))));
