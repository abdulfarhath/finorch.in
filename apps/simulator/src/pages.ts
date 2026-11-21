// B8.1 synthetic REG-01-like forms and HTML (A-02): written from public knowledge of the form, never
// copied from the live portal. Labels follow the public REG-01 wording; values are never logged.
// Markup speaks the snapshot's language: <label for>, aria-invalid on bad fields, inline
// `field_error error-msg` + role="alert" error text, gate words on gate controls.
import { type CanaryClient, zEmail, zIfsc, zMobile, zPan, zPin } from "@orchesh/shared";

/** Fixed synthetic gate inputs (docs/08 §2: fixed captcha image, fixed OTP code). Not secrets. */
export const SIM = {
  username: "sim_user",
  password: "Sim@12345",
  captcha: "7XK2QF",
  otp: "123456",
} as const;

export type Kind = "text" | "email" | "tel" | "date" | "password" | "select" | "radio" | "checkbox" | "checks" | "file";

export interface Field {
  name: string;
  label: string;
  kind?: Kind;
  required?: boolean;
  options?: readonly string[];
  valid?: (v: string) => boolean;
  msg?: string;
  hint?: string;
  /** Profile key the field takes (`client.<bind>`); used by clients.ts pre-fill and eval cases. */
  bind?: Exclude<keyof CanaryClient, "ref">;
}

const req = (name: string, label: string, more: Partial<Field> = {}): Field => ({ name, label, required: true, ...more });
const opt = (name: string, label: string, more: Partial<Field> = {}): Field => ({ name, label, ...more });
const ok = (s: { safeParse(v: unknown): { success: boolean } }) => (v: string) => s.safeParse(v).success;
const re = (r: RegExp) => (v: string) => r.test(v);
const DATE = { kind: "date" as const, valid: re(/^\d{4}-\d{2}-\d{2}$/), msg: "Enter a valid date" };

// shortcut: 10 states, not all 36 states/UTs — upgrade: full State/UT list with codes
export const STATES: Record<string, string> = {
  "Andhra Pradesh": "37", Delhi: "07", Gujarat: "24", Karnataka: "29", Kerala: "32",
  Maharashtra: "27", "Tamil Nadu": "33", Telangana: "36", "Uttar Pradesh": "09", "West Bengal": "19",
};
const STATE_NAMES = Object.keys(STATES);
const CONSTITUTIONS = [
  "Proprietorship", "Partnership", "Hindu Undivided Family", "Private Limited Company", "Public Limited Company",
  "Limited Liability Partnership", "Society / Club / Trust / AOP", "Others",
];
const GENDER = ["Male", "Female", "Others"];
const EMAIL = { kind: "email" as const, valid: ok(zEmail), msg: "Enter a valid email address" };
const MOBILE = { kind: "tel" as const, valid: ok(zMobile), msg: "Enter a valid 10-digit mobile number" };
const PAN = { valid: ok(zPan), msg: "Enter a valid PAN (format AAAAA9999A)" };
const AADHAAR = { valid: re(/^\d{12}$/), msg: "Enter a valid 12-digit Aadhaar Number" };
const PIN = { valid: ok(zPin), msg: "Enter a valid 6-digit PIN Code" };

export const PART_A: readonly Field[] = [
  req("applicant_type", "I am a", {
    kind: "select",
    options: ["Taxpayer", "Tax Deductor", "Tax Collector (e-Commerce)", "GST Practitioner", "Non Resident Taxable Person", "Others"],
  }),
  req("state", "State / UT", { kind: "select", options: STATE_NAMES, bind: "address.state" }),
  req("district", "District", { bind: "address.city" }),
  req("legal_name", "Legal Name of the Business (As mentioned in PAN)", { bind: "legal_name" }),
  req("pan", "Permanent Account Number (PAN)", { ...PAN, bind: "pan" }),
  req("email", "Email Address", { ...EMAIL, bind: "email", hint: "OTP will be sent to this Email Address" }),
  req("mobile", "Mobile Number", { ...MOBILE, bind: "mobile", hint: "+91. Separate OTP will be sent to this mobile number" }),
];

export const LOGIN: readonly Field[] = [req("username", "Username"), req("password", "Password", { kind: "password" })];

/** One promoter / partner row; field names get the `p<i>_` prefix (promoterRows). */
const PROMOTER: readonly Field[] = [
  req("first_name", "First Name"),
  opt("middle_name", "Middle Name"),
  req("last_name", "Last Name"),
  req("father_first_name", "Name of Father - First Name"),
  req("dob", "Date of Birth", DATE),
  req("mobile", "Mobile Number", { ...MOBILE, bind: "mobile" }),
  req("email", "Email Address", { ...EMAIL, bind: "email" }),
  req("gender", "Gender", { kind: "radio", options: GENDER }),
  req("designation", "Designation / Status"),
  opt("din", "Director Identification Number (DIN)", { valid: re(/^\d{8}$/), msg: "Enter a valid 8-digit DIN" }),
  opt("citizen", "Are you a citizen of India?", { kind: "checkbox" }),
  req("pan", "Permanent Account Number (PAN)", { ...PAN, bind: "pan" }),
  opt("aadhaar", "Aadhaar Number", { ...AADHAAR, bind: "aadhaar" }),
  req("building", "Building No. / Flat No.", { bind: "address.line1" }),
  req("city", "City / Town / Locality / Village", { bind: "address.city" }),
  req("state", "State", { kind: "select", options: STATE_NAMES, bind: "address.state" }),
  req("pin", "PIN Code", { ...PIN, bind: "address.pin" }),
  req("photo", "Photograph", { kind: "file", hint: "JPEG, up to 100 KB" }),
  opt("also_signatory", "Also Authorized Signatory", { kind: "checkbox" }),
];
export const PROMOTER_BASE = PROMOTER.map((f) => f.name);
export const MAX_PROMOTERS = 10;
export const promoterRows = (count: number): Field[][] =>
  Array.from({ length: count }, (_, i) => PROMOTER.map((f) => ({ ...f, name: `p${i + 1}_${f.name}` })));

export type TabId = "business" | "promoters" | "signatory" | "place" | "bank" | "goods" | "verification";
export interface Tab {
  id: TabId;
  title: string;
  /** Empty for promoters: its fields are the repeatable rows. */
  fields: readonly Field[];
  /** Cross-field check after the field checks. */
  check?: (v: Record<string, string>) => Record<string, string>;
}

export const TABS: readonly Tab[] = [
  {
    id: "business",
    title: "Business Details",
    fields: [
      opt("trade_name", "Trade Name", { bind: "trade_name" }),
      req("constitution", "Constitution of Business", { kind: "select", options: CONSTITUTIONS, bind: "constitution" }),
      req("b_district", "District", { bind: "address.city" }),
      req("composition", "Option for Composition", { kind: "radio", options: ["Yes", "No"] }),
      req("commencement", "Date of commencement of Business", DATE),
      req("liability_date", "Date on which liability to register arises", DATE),
      req("reason", "Reason to obtain registration", {
        kind: "select",
        options: [
          "Voluntary Basis", "Crossing the Threshold", "Inter-State supply", "Liability to pay as recipient of goods or services",
          "Supplies on behalf of other taxable Person", "Selling through e-Commerce portal", "Others",
        ],
      }),
      opt("constitution_proof", "Proof of Constitution of Business", { kind: "file", hint: "Partnership deed / Registration certificate (PDF or JPEG)" }),
    ],
  },
  { id: "promoters", title: "Promoter / Partners", fields: [] },
  {
    id: "signatory",
    title: "Authorized Signatory",
    fields: [
      opt("as_primary", "Primary Authorized Signatory", { kind: "checkbox" }),
      req("as_first_name", "First Name"),
      opt("as_middle_name", "Middle Name"),
      req("as_last_name", "Last Name"),
      req("as_father_first_name", "Name of Father - First Name"),
      req("as_dob", "Date of Birth", DATE),
      req("as_mobile", "Mobile Number", { ...MOBILE, bind: "mobile" }),
      req("as_email", "Email Address", { ...EMAIL, bind: "email" }),
      req("as_gender", "Gender", { kind: "radio", options: GENDER }),
      req("as_designation", "Designation / Status"),
      req("as_pan", "Permanent Account Number (PAN)", { ...PAN, bind: "pan" }),
      opt("as_aadhaar", "Aadhaar Number", { ...AADHAAR, bind: "aadhaar" }),
      req("as_proof_type", "Proof of details of Authorized Signatory", {
        kind: "select",
        options: ["Letter of Authorisation", "Copy of resolution passed by BoD / Managing Committee"],
      }),
      req("as_proof", "Upload Proof of Authorized Signatory", { kind: "file", hint: "PDF or JPEG, up to 1 MB" }),
      req("as_photo", "Photograph", { kind: "file", hint: "JPEG, up to 100 KB" }),
    ],
  },
  {
    id: "place",
    title: "Principal Place of Business",
    fields: [
      req("pp_pin", "PIN Code", { ...PIN, bind: "address.pin" }),
      req("pp_state", "State", { kind: "select", options: STATE_NAMES, bind: "address.state" }),
      req("pp_district", "District", { bind: "address.city" }),
      req("pp_city", "City / Town / Locality / Village", { bind: "address.city" }),
      req("pp_street", "Road / Street", { bind: "address.line1" }),
      opt("pp_premises", "Name of the Premises / Building"),
      req("pp_building", "Building No. / Flat No.", { bind: "address.line1" }),
      opt("pp_floor", "Floor No."),
      opt("pp_landmark", "Nearby Landmark"),
      req("pp_email", "Office Email Address", { ...EMAIL, bind: "email" }),
      opt("pp_phone", "Office Telephone Number", { kind: "tel", valid: re(/^\d{6,12}$/), msg: "Enter a valid telephone number" }),
      req("pp_mobile", "Mobile Number", { ...MOBILE, bind: "mobile" }),
      req("pp_possession", "Nature of possession of premises", {
        kind: "select",
        options: ["Own", "Leased", "Rented", "Consent", "Shared", "Others"],
      }),
      req("pp_proof_type", "Proof of Principal Place of Business", {
        kind: "select",
        options: ["Electricity Bill", "Legal Ownership Document", "Municipal Khata Copy", "Property Tax Receipt", "Rent / Lease Agreement", "Consent Letter"],
      }),
      req("pp_proof", "Upload Proof of Principal Place of Business", { kind: "file", hint: "PDF or JPEG, up to 1 MB" }),
      req("pp_activity", "Nature of Business Activity being carried out at above mentioned premises", {
        kind: "checks",
        options: [
          "Bonded Warehouse", "EOU / STP / EHTP", "Export", "Factory / Manufacturing", "Import", "Supplier of Services",
          "Leasing Business", "Office / Sale Office", "Recipient of Goods or Services", "Retail Business",
          "Warehouse / Depot", "Wholesale Business", "Works Contract", "Others",
        ],
      }),
    ],
  },
  {
    id: "bank",
    title: "Bank Accounts",
    fields: [
      req("bank_account", "Account Number", { valid: re(/^\d{9,18}$/), msg: "Enter a valid Account Number", bind: "bank.account" }),
      req("bank_type", "Type of Account", {
        kind: "select",
        options: ["Savings", "Current", "Cash Credit", "Overdraft", "Non Resident External (NRE)", "Others"],
      }),
      req("bank_ifsc", "IFSC", { valid: ok(zIfsc), msg: "Enter a valid IFSC (11 characters)", bind: "bank.ifsc" }),
      req("bank_proof_type", "Proof of details of Bank Account", {
        kind: "select",
        options: ["Bank Passbook (first page)", "Bank Statement", "Cancelled Cheque"],
      }),
      req("bank_proof", "Upload Proof of Bank Account", { kind: "file", hint: "PDF or JPEG, up to 1 MB" }),
    ],
  },
  {
    id: "goods",
    title: "Goods and Services",
    fields: [
      opt("hsn", "HSN Code (Goods)", { valid: re(/^\d{4,8}$/), msg: "Enter a valid HSN Code (4 to 8 digits)", hint: "Search HSN Chapter by Name or Code" }),
      opt("sac", "SAC Code (Services)", { valid: re(/^99\d{4}$/), msg: "Enter a valid SAC Code (6 digits, starts with 99)" }),
    ],
    check: (v): Record<string, string> => (v.hsn || v.sac ? {} : { hsn: "Enter at least one HSN or SAC code" }),
  },
  {
    id: "verification",
    title: "Verification",
    fields: [
      req("declaration", "I hereby solemnly affirm and declare that the information given herein above is true and correct to the best of my knowledge and belief and nothing has been concealed therefrom.", { kind: "checkbox" }),
      req("ver_signatory", "Name of Authorized Signatory"),
      req("ver_place", "Place", { bind: "address.city" }),
      req("ver_designation", "Designation / Status"),
    ],
  },
];

/** Field checks on a posted form. Values are kept even when invalid (the portal keeps them too). */
export function validate(fields: readonly Field[], body: URLSearchParams, prev: Record<string, string>) {
  const values: Record<string, string> = {};
  const errors: Record<string, string> = {};
  for (const f of fields) {
    let v = f.kind === "checks" ? body.getAll(f.name).join("|") : (body.get(f.name) ?? "").trim();
    // shortcut: uploads keep only the file name (urlencoded post) — upgrade: multipart parse + size/type checks
    if (f.kind === "file" && !v) v = prev[f.name] ?? "";
    values[f.name] = v;
    if (!v) {
      if (f.required) errors[f.name] = f.kind === "file" ? "Please upload the document" : f.kind === "checkbox" ? "Please tick this box" : `${f.label} is required`;
      continue;
    }
    const bad = f.kind === "checks" ? v.split("|").some((x) => !f.options?.includes(x)) : f.options && !f.options.includes(v);
    if (bad) errors[f.name] = "Select a valid option";
    else if (f.valid && !f.valid(v)) errors[f.name] = f.msg ?? `Enter a valid ${f.label}`;
  }
  return { values, errors };
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const errHtml = (id: string, error?: string) =>
  error ? `<span class="field_error error-msg" id="${id}_err" role="alert">${esc(error)}</span>` : "";

/** One labelled control with its inline error. Password values are never echoed. */
export function fieldHtml(f: Field, value: string, error?: string): string {
  const id = `f_${f.name}`;
  const inv = error ? ` aria-invalid="true" aria-describedby="${id}_err"` : "";
  const reqA = f.required ? ` aria-required="true"` : "";
  const hint = f.hint ? `<span class="hint">${esc(f.hint)}</span>` : "";
  const label = `<label for="${id}">${esc(f.label)}</label>`;
  let control: string;
  switch (f.kind ?? "text") {
    case "select":
      control = `${label}<select id="${id}" name="${f.name}"${reqA}${inv}><option value="">Select</option>${(f.options ?? [])
        .map((o) => `<option value="${esc(o)}"${o === value ? " selected" : ""}>${esc(o)}</option>`)
        .join("")}</select>`;
      break;
    case "radio":
    case "checks": {
      const type = f.kind === "radio" ? "radio" : "checkbox";
      const picked = value.split("|");
      control = `<fieldset${f.kind === "radio" ? ` role="radiogroup"${reqA}` : ""}><legend>${esc(f.label)}</legend>${(f.options ?? [])
        .map(
          (o, i) =>
            `<label for="${id}_${i}"><input type="${type}" id="${id}_${i}" name="${f.name}" value="${esc(o)}"${picked.includes(o) ? " checked" : ""}${inv}> ${esc(o)}</label>`,
        )
        .join("")}</fieldset>`;
      break;
    }
    case "checkbox":
      control = `<label for="${id}"><input type="checkbox" id="${id}" name="${f.name}" value="on"${value === "on" ? " checked" : ""}${reqA}${inv}> ${esc(f.label)}</label>`;
      break;
    case "file":
      control = `${label}<input type="file" id="${id}" name="${f.name}" accept=".pdf,.jpg,.jpeg"${value ? "" : reqA}${inv}>${value ? `<span class="hint">Uploaded: ${esc(value)}</span>` : ""}`;
      break;
    case "password":
      control = `${label}<input type="password" id="${id}" name="${f.name}" autocomplete="off"${reqA}${inv}>`;
      break;
    default:
      control = `${label}<input type="${f.kind ?? "text"}" id="${id}" name="${f.name}" value="${esc(value)}" autocomplete="off"${reqA}${inv}>`;
  }
  return `<div class="field${f.required ? " req" : ""}">${control}${hint}${errHtml(id, error)}</div>`;
}

export const fieldsHtml = (fields: readonly Field[], data: Record<string, string>, errors: Record<string, string>) =>
  fields.map((f) => fieldHtml(f, data[f.name] ?? "", errors[f.name])).join("");

const CAPTCHA_IMG = encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="48"><rect width="100%" height="100%" fill="#e8e8e8"/><text x="18" y="33" font-family="monospace" font-size="26" fill="#333" transform="rotate(-3 80 24)">${SIM.captcha}</text></svg>`,
);

/** CAPTCHA gate control: fixed image + text box. The typed value is checked, never stored. */
export const captchaHtml = (error?: string) =>
  `<div class="field req"><img src="data:image/svg+xml,${CAPTCHA_IMG}" alt="Captcha image" width="160" height="48">
<label for="f_captcha">Captcha: type the characters you see in the image</label>
<input id="f_captcha" name="captcha" autocomplete="off" aria-required="true"${error ? ` aria-invalid="true" aria-describedby="f_captcha_err"` : ""}>${errHtml("f_captcha", error)}</div>`;

/** OTP gate control. The typed value is checked, never stored. */
export const otpHtml = (name: string, label: string, error?: string) =>
  `<div class="field req"><label for="f_${name}">${esc(label)}</label>
<input id="f_${name}" name="${name}" inputmode="numeric" autocomplete="one-time-code" maxlength="6" aria-required="true"${error ? ` aria-invalid="true" aria-describedby="f_${name}_err"` : ""}>${errHtml(`f_${name}`, error)}</div>`;

export const notice = (text: string) => `<p class="notice" role="status">${esc(text)}</p>`;

export const form = (inner: string, buttons: string) =>
  `<form method="post" novalidate>${inner}<div class="actions">${buttons}</div></form>`;

export const button = (label: string, name?: string, value?: string) =>
  `<button type="submit"${name ? ` name="${name}" value="${esc(value ?? "")}"` : ""}>${esc(label)}</button>`;

/** Part B tab strip. Saved tabs carry the word "Saved" + a tick (state is never colour only). */
export const tabsNav = (current: TabId | "review", saved: ReadonlySet<TabId>) =>
  `<nav aria-label="Application sections"><ol class="tabs">${TABS.map(
    (t) =>
      `<li><a href="/registration/partB/${t.id}"${t.id === current ? ` aria-current="page"` : ""}>${esc(t.title)}${saved.has(t.id) ? ` <span class="saved">&#10003; Saved</span>` : ""}</a></li>`,
  ).join("")}<li><a href="/registration/review"${current === "review" ? ` aria-current="page"` : ""}>Review</a></li></ol></nav>`;

const CSS = `body{font-family:system-ui,sans-serif;margin:0;background:#f4f6f8;color:#1a1a1a}
header{background:#1d3b63;color:#fff;padding:.75rem 1.5rem}.brand{font-weight:700;margin:0}.banner{margin:.25rem 0 0;font-size:.85rem}
main{max-width:60rem;margin:1.5rem auto;background:#fff;padding:1.5rem;border-radius:6px}
.field{display:flex;flex-direction:column;gap:.25rem;margin:0 0 1rem}.req>label::after,.req legend::after{content:" *";color:#b00020}
input,select,button{font:inherit;padding:.4rem}fieldset{border:1px solid #ccc;margin:0 0 1rem}fieldset label{margin-right:1rem}
.hint{font-size:.85rem;color:#555}.field_error{color:#b00020;font-size:.9rem}.field_error::before{content:"\\26A0  "}
[aria-invalid="true"]{border:2px solid #b00020}.notice{background:#fff7d6;padding:.5rem}.sim-notice{color:#555}
.actions{display:flex;gap:.75rem;margin-top:1rem}button{background:#1d3b63;color:#fff;border:0;border-radius:4px;padding:.5rem 1rem;cursor:pointer}
.tabs{display:flex;flex-wrap:wrap;gap:.5rem;list-style:none;padding:0}.tabs a{display:block;padding:.4rem .6rem;border:1px solid #ccc;border-radius:4px}
.tabs a[aria-current]{background:#1d3b63;color:#fff}.saved{color:#1b7a3a}.tabs a[aria-current] .saved{color:#c8f5d4}
:focus-visible{outline:3px solid #f5a623;outline-offset:2px}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:.4rem}
.sim-modal{position:fixed;inset:0;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;z-index:10}
.sim-modal-box{background:#fff;padding:1.5rem;max-width:28rem;border-radius:6px}dl{display:grid;grid-template-columns:18rem 1fr;gap:.25rem 1rem}dt{font-weight:600}`;

/** Full page. `extra` = drift HTML (modal, injection text). Focus goes to the first invalid field. */
export const layout = (title: string, main: string, extra = "") =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} | GST Simulator</title><style>${CSS}</style></head><body>
<header><p class="brand">Goods and Services Tax - Registration Simulator</p><p class="banner">Synthetic test pages for Orchesh. Not a government website. Never enter real data.</p></header>
<main id="main"><h1>${esc(title)}</h1>${main}</main>${extra}
<script>document.querySelector('[aria-invalid="true"]')?.focus()</script></body></html>`;
