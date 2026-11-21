/**
 * CANARY values — every fake personal value used anywhere in Orchesh (seed, simulator, evals).
 * None of these are real. They pass format checks (PAN shape, GSTIN checksum, Aadhaar Verhoeff)
 * so validators accept them. Any of them appearing in an AI request, log or blob is a leak.
 */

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

/** Profile shape of one synthetic client. Keys are bind names without the `client.` prefix. */
export interface CanaryClient {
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

export const CANARY_CLIENTS: CanaryClient[] = ([1, 2, 3, 4, 5] as const).map((i) => {
  const [city, state, pin] = CITY[i - 1]!;
  return {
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
  };
});

/** Every canary string — the leak scanner searches for these. */
export const CANARY_VALUES: readonly string[] = Object.values(CANARY);
