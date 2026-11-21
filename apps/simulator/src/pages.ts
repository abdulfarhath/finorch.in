// B8.1 synthetic REG-01-like forms and HTML (A-02): written from public knowledge of the form, never
// copied from the live portal. Labels follow the public REG-01 wording; values are never logged.
// Markup speaks the snapshot's language: <label for>, aria-invalid on bad fields, inline
// `field_error error-msg` + role="alert" error text, gate words on gate controls.
import { type CanaryClient, type PersonKey, PROMOTER_SLOTS, zEmail, zIfsc, zMobile, zPan, zPin } from "@orchesh/shared";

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
  /** District text box: name of the State field whose districts it suggests (datalist; any text is accepted). */
  districtsOf?: string;
  /** File fields: size limit in KB (default 1024) and JPEG only (default PDF or JPEG). */
  maxKb?: number;
  jpegOnly?: boolean;
  /** Profile key the field takes (`client.<bind>`); used by clients.ts pre-fill and eval cases. */
  bind?: ProfileKey;
  /** Promoter row fields: the per-person profile key; row n binds `promoter<n>.<person>` (promoterRows). */
  person?: PersonKey;
}
export type ProfileKey = Exclude<keyof CanaryClient, "ref">;

const req = (name: string, label: string, more: Partial<Field> = {}): Field => ({ name, label, required: true, ...more });
const opt = (name: string, label: string, more: Partial<Field> = {}): Field => ({ name, label, ...more });
const ok = (s: { safeParse(v: unknown): { success: boolean } }) => (v: string) => s.safeParse(v).success;
const re = (r: RegExp) => (v: string) => r.test(v);
const DATE = { kind: "date" as const, valid: re(/^\d{4}-\d{2}-\d{2}$/), msg: "Enter a valid date" };

const st = (code: string, ...districts: string[]) => ({ code, districts });
/** All 28 States and 8 Union Territories: GST state code + a few districts each (public reference data). */
// shortcut: 3 districts per State / UT, offered as suggestions only (District stays a free text box) — upgrade: full district list and a State-dependent District select
export const STATES: Record<string, { code: string; districts: readonly string[] }> = {
  "Andaman and Nicobar Islands": st("35", "Nicobars", "North and Middle Andaman", "South Andamans"),
  "Andhra Pradesh": st("37", "Guntur", "Krishna", "Visakhapatnam"),
  "Arunachal Pradesh": st("12", "Papum Pare", "Tawang", "West Kameng"),
  Assam: st("18", "Dibrugarh", "Kamrup Metropolitan", "Nagaon"),
  Bihar: st("10", "Gaya", "Muzaffarpur", "Patna"),
  Chandigarh: st("04", "Chandigarh"),
  Chhattisgarh: st("22", "Bilaspur", "Durg", "Raipur"),
  "Dadra and Nagar Haveli and Daman and Diu": st("26", "Dadra and Nagar Haveli", "Daman", "Diu"),
  Delhi: st("07", "Central Delhi", "New Delhi", "South Delhi"),
  Goa: st("30", "North Goa", "South Goa"),
  Gujarat: st("24", "Ahmedabad", "Surat", "Vadodara"),
  Haryana: st("06", "Faridabad", "Gurugram", "Hisar"),
  "Himachal Pradesh": st("02", "Kangra", "Mandi", "Shimla"),
  "Jammu and Kashmir": st("01", "Anantnag", "Jammu", "Srinagar"),
  Jharkhand: st("20", "Dhanbad", "East Singhbhum", "Ranchi"),
  Karnataka: st("29", "Belagavi", "Bengaluru Urban", "Mysuru"),
  Kerala: st("32", "Ernakulam", "Kozhikode", "Thiruvananthapuram"),
  Ladakh: st("38", "Kargil", "Leh"),
  Lakshadweep: st("31", "Lakshadweep"),
  "Madhya Pradesh": st("23", "Bhopal", "Indore", "Jabalpur"),
  Maharashtra: st("27", "Mumbai City", "Nagpur", "Pune"),
  Manipur: st("14", "Churachandpur", "Imphal East", "Imphal West"),
  Meghalaya: st("17", "East Khasi Hills", "Ri Bhoi", "West Garo Hills"),
  Mizoram: st("15", "Aizawl", "Champhai", "Lunglei"),
  Nagaland: st("13", "Dimapur", "Kohima", "Mokokchung"),
  Odisha: st("21", "Cuttack", "Ganjam", "Khordha"),
  Puducherry: st("34", "Karaikal", "Mahe", "Puducherry"),
  Punjab: st("03", "Amritsar", "Jalandhar", "Ludhiana"),
  Rajasthan: st("08", "Jaipur", "Jodhpur", "Udaipur"),
  Sikkim: st("11", "Gangtok", "Namchi", "Pakyong"),
  "Tamil Nadu": st("33", "Chennai", "Coimbatore", "Madurai"),
  Telangana: st("36", "Hyderabad", "Nizamabad", "Warangal"),
  Tripura: st("16", "Dhalai", "Gomati", "West Tripura"),
  "Uttar Pradesh": st("09", "Kanpur Nagar", "Lucknow", "Varanasi"),
  Uttarakhand: st("05", "Dehradun", "Haridwar", "Nainital"),
  "West Bengal": st("19", "Darjeeling", "Howrah", "Kolkata"),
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
const PHOTO = { kind: "file" as const, hint: "JPEG, up to 100 KB", maxKb: 100, jpegOnly: true };
const DOC = { kind: "file" as const, hint: "PDF or JPEG, up to 1 MB" };

export const PART_A: readonly Field[] = [
  req("applicant_type", "I am a", {
    kind: "select",
    options: ["Taxpayer", "Tax Deductor", "Tax Collector (e-Commerce)", "GST Practitioner", "Non Resident Taxable Person", "Others"],
    bind: "applicant_type",
  }),
  req("state", "State / UT", { kind: "select", options: STATE_NAMES, bind: "address.state" }),
  req("district", "District", { bind: "address.city", districtsOf: "state" }),
  req("legal_name", "Legal Name of the Business (As mentioned in PAN)", { bind: "legal_name" }),
  req("pan", "Permanent Account Number (PAN)", { ...PAN, bind: "pan" }),
  req("email", "Email Address", { ...EMAIL, bind: "email", hint: "OTP will be sent to this Email Address" }),
  req("mobile", "Mobile Number", { ...MOBILE, bind: "mobile", hint: "+91. Separate OTP will be sent to this mobile number" }),
];

export const LOGIN: readonly Field[] = [req("username", "Username"), req("password", "Password", { kind: "password" })];

/** One promoter / partner row; field names get the `p<i>_` prefix (promoterRows). */
const PROMOTER: readonly Field[] = [
  req("first_name", "First Name", { person: "first_name" }),
  opt("middle_name", "Middle Name"),
  req("last_name", "Last Name", { person: "last_name" }),
  req("father_first_name", "Name of Father - First Name", { person: "father_first_name" }),
  req("dob", "Date of Birth", { ...DATE, person: "dob" }),
  req("mobile", "Mobile Number", { ...MOBILE, person: "mobile" }),
  req("email", "Email Address", { ...EMAIL, person: "email" }),
  req("gender", "Gender", { kind: "radio", options: GENDER, person: "gender" }),
  req("designation", "Designation / Status", { person: "designation" }),
  opt("din", "Director Identification Number (DIN)", { valid: re(/^\d{8}$/), msg: "Enter a valid 8-digit DIN", person: "din" }),
  opt("citizen", "Are you a citizen of India?", { kind: "checkbox" }),
  req("pan", "Permanent Account Number (PAN)", { ...PAN, person: "pan" }),
  opt("aadhaar", "Aadhaar Number", { ...AADHAAR, person: "aadhaar" }),
  req("building", "Building No. / Flat No.", { person: "address.line1" }),
  req("city", "City / Town / Locality / Village", { person: "address.city" }),
  req("state", "State", { kind: "select", options: STATE_NAMES, person: "address.state" }),
  req("pin", "PIN Code", { ...PIN, person: "address.pin" }),
  req("photo", "Photograph", PHOTO),
  opt("also_signatory", "Also Authorized Signatory", { kind: "checkbox" }),
];
export const PROMOTER_BASE = PROMOTER.map((f) => f.name);
export const MAX_PROMOTERS = 10;
/** The fields of promoter row `n` (1-based): `p<n>_` names, `promoter<n>.<person>` binds within the profile slots. */
export const promoterRow = (n: number): Field[] =>
  PROMOTER.map(({ person, ...f }) => ({ ...f, name: `p${n}_${f.name}`, ...(person && n <= PROMOTER_SLOTS ? { bind: `promoter${n}.${person}` as ProfileKey } : {}) }));
export const promoterRows = (count: number): Field[][] => Array.from({ length: count }, (_, i) => promoterRow(i + 1));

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
      req("b_district", "District", { bind: "address.city", districtsOf: "state" }),
      req("composition", "Option for Composition", { kind: "radio", options: ["Yes", "No"], bind: "business.composition" }),
      req("commencement", "Date of commencement of Business", { ...DATE, bind: "business.commencement" }),
      req("liability_date", "Date on which liability to register arises", { ...DATE, bind: "business.liability_date" }),
      req("reason", "Reason to obtain registration", {
        kind: "select",
        options: [
          "Voluntary Basis", "Crossing the Threshold", "Inter-State supply", "Liability to pay as recipient of goods or services",
          "Supplies on behalf of other taxable Person", "Selling through e-Commerce portal", "Others",
        ],
        bind: "business.reason",
      }),
      opt("constitution_proof", "Proof of Constitution of Business", { kind: "file", hint: "Partnership deed / Registration certificate (PDF or JPEG)" }),
    ],
  },
  { id: "promoters", title: "Promoter / Partners", fields: [] }, // one entry form + the saved rows (server.ts)
  {
    id: "signatory",
    title: "Authorized Signatory",
    fields: [
      opt("as_primary", "Primary Authorized Signatory", { kind: "checkbox" }),
      req("as_first_name", "First Name", { bind: "signatory.first_name" }),
      opt("as_middle_name", "Middle Name"),
      req("as_last_name", "Last Name", { bind: "signatory.last_name" }),
      req("as_father_first_name", "Name of Father - First Name", { bind: "signatory.father_first_name" }),
      req("as_dob", "Date of Birth", { ...DATE, bind: "signatory.dob" }),
      req("as_mobile", "Mobile Number", { ...MOBILE, bind: "signatory.mobile" }),
      req("as_email", "Email Address", { ...EMAIL, bind: "signatory.email" }),
      req("as_gender", "Gender", { kind: "radio", options: GENDER, bind: "signatory.gender" }),
      req("as_designation", "Designation / Status", { bind: "signatory.designation" }),
      req("as_pan", "Permanent Account Number (PAN)", { ...PAN, bind: "signatory.pan" }),
      opt("as_aadhaar", "Aadhaar Number", { ...AADHAAR, bind: "signatory.aadhaar" }),
      req("as_proof_type", "Proof of details of Authorized Signatory", {
        kind: "select",
        options: ["Letter of Authorisation", "Copy of resolution passed by BoD / Managing Committee"],
        bind: "signatory.proof_type",
      }),
      req("as_proof", "Upload Proof of Authorized Signatory", DOC),
      req("as_photo", "Photograph", PHOTO),
    ],
  },
  {
    id: "place",
    title: "Principal Place of Business",
    fields: [
      req("pp_pin", "PIN Code", { ...PIN, bind: "address.pin" }),
      req("pp_state", "State", { kind: "select", options: STATE_NAMES, bind: "address.state" }),
      req("pp_district", "District", { bind: "address.city", districtsOf: "pp_state" }),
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
        bind: "place.possession",
      }),
      req("pp_proof_type", "Proof of Principal Place of Business", {
        kind: "select",
        options: ["Electricity Bill", "Legal Ownership Document", "Municipal Khata Copy", "Property Tax Receipt", "Rent / Lease Agreement", "Consent Letter"],
        bind: "place.proof_type",
      }),
      req("pp_proof", "Upload Proof of Principal Place of Business", DOC),
      req("pp_activity", "Nature of Business Activity being carried out at above mentioned premises", {
        kind: "checks",
        options: [
          "Bonded Warehouse", "EOU / STP / EHTP", "Export", "Factory / Manufacturing", "Import", "Supplier of Services",
          "Leasing Business", "Office / Sale Office", "Recipient of Goods or Services", "Retail Business",
          "Warehouse / Depot", "Wholesale Business", "Works Contract", "Others",
        ],
        bind: "place.activity", // one activity per profile; the recipe ticks its box (`when` branch per option)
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
        bind: "bank.type",
      }),
      req("bank_ifsc", "IFSC", { valid: ok(zIfsc), msg: "Enter a valid IFSC (11 characters)", bind: "bank.ifsc" }),
      req("bank_proof_type", "Proof of details of Bank Account", {
        kind: "select",
        options: ["Bank Passbook (first page)", "Bank Statement", "Cancelled Cheque"],
        bind: "bank.proof_type",
      }),
      req("bank_proof", "Upload Proof of Bank Account", DOC),
    ],
  },
  {
    id: "goods",
    title: "Goods and Services",
    fields: [
      opt("hsn", "HSN Code (Goods)", { valid: re(/^\d{4,8}$/), msg: "Enter a valid HSN Code (4 to 8 digits)", hint: "Search HSN Chapter by Name or Code", bind: "goods.hsn" }),
      opt("sac", "SAC Code (Services)", { valid: re(/^99\d{4}$/), msg: "Enter a valid SAC Code (6 digits, starts with 99)" }),
    ],
    check: (v): Record<string, string> => (v.hsn || v.sac ? {} : { hsn: "Enter at least one HSN or SAC code" }),
  },
  {
    id: "verification",
    title: "Verification",
    // The declaration is on the submit page, beside the signing buttons, as on the portal's last step (R1: human).
    fields: [
      req("ver_signatory", "Name of Authorized Signatory", { bind: "signatory.full_name" }),
      req("ver_place", "Place", { bind: "address.city" }),
      req("ver_designation", "Designation / Status", { bind: "signatory.designation" }),
    ],
  },
];

/** Declaration on the submit page: ticked by the human only, with the signing choice (R1, A-67). */
export const DECLARATION: Field = req(
  "declaration",
  "I hereby solemnly affirm and declare that the information given herein above is true and correct to the best of my knowledge and belief and nothing has been concealed therefrom.",
  { kind: "checkbox" },
);

/** One uploaded file, held in memory for the session (never written to disk). */
export interface Upload { name: string; type: "application/pdf" | "image/jpeg"; bytes: Buffer }

/** Type by content, as the portal does: the file name and the browser's MIME type are not trusted. */
const sniff = (b: Buffer): Upload["type"] | undefined =>
  b.subarray(0, 5).toString("latin1") === "%PDF-" ? "application/pdf"
    : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? "image/jpeg"
    : undefined;

/**
 * Field checks on a posted form. Values are kept even when invalid (the portal keeps them too).
 * File fields take their file from `uploads` (multipart posts); the value is the file name. A file that
 * fails the type or size check is dropped and an earlier accepted file stays. `files` = the accepted ones.
 */
export function validate(
  fields: readonly Field[], body: URLSearchParams, prev: Record<string, string>,
  uploads: ReadonlyMap<string, { name: string; bytes: Buffer }> = new Map(),
) {
  const values: Record<string, string> = {};
  const errors: Record<string, string> = {};
  const files = new Map<string, Upload>();
  for (const f of fields) {
    if (f.kind === "file") {
      const up = uploads.get(f.name);
      const type = up && sniff(up.bytes);
      const maxKb = f.maxKb ?? 1024;
      if (up && (!type || (f.jpegOnly && type !== "image/jpeg"))) errors[f.name] = f.jpegOnly ? "Upload a JPEG file" : "Upload a PDF or JPEG file";
      else if (up && up.bytes.length > maxKb * 1024) errors[f.name] = `File size must not exceed ${maxKb < 1024 ? `${maxKb} KB` : `${maxKb / 1024} MB`}`;
      else if (up && type) files.set(f.name, { name: up.name, type, bytes: up.bytes });
      values[f.name] = files.get(f.name)?.name ?? prev[f.name] ?? "";
      if (!values[f.name] && f.required) errors[f.name] ??= "Please upload the document";
      continue;
    }
    const v = f.kind === "checks" ? body.getAll(f.name).join("|") : (body.get(f.name) ?? "").trim();
    values[f.name] = v;
    if (!v) {
      if (f.required) errors[f.name] = f.kind === "checkbox" ? "Please tick this box" : `${f.label} is required`;
      continue;
    }
    const bad = f.kind === "checks" ? v.split("|").some((x) => !f.options?.includes(x)) : f.options && !f.options.includes(v);
    if (bad) errors[f.name] = "Select a valid option";
    else if (f.valid && !f.valid(v)) errors[f.name] = f.msg ?? `Enter a valid ${f.label}`;
  }
  return { values, errors, files };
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
      control = `${label}<input type="${f.kind ?? "text"}" id="${id}" name="${f.name}" value="${esc(value)}" autocomplete="off"${f.districtsOf ? ` list="dl_${f.name}"` : ""}${reqA}${inv}>`;
  }
  return `<div class="field${f.required ? " req" : ""}">${control}${hint}${errHtml(id, error)}</div>`;
}

/** District suggestions: the districts of the chosen State, or of every State while none is chosen. */
const districtList = (id: string, state: string) =>
  `<datalist id="${id}">${(STATES[state]?.districts ?? Object.values(STATES).flatMap((s) => s.districts))
    .map((d) => `<option value="${esc(d)}">`).join("")}</datalist>`;

export const fieldsHtml = (fields: readonly Field[], data: Record<string, string>, errors: Record<string, string>) =>
  fields.map((f) => fieldHtml(f, data[f.name] ?? "", errors[f.name]) +
    (f.districtsOf ? districtList(`dl_${f.name}`, data[f.districtsOf] ?? "") : "")).join("");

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
  `<form method="post"${inner.includes(`type="file"`) ? ` enctype="multipart/form-data"` : ""} novalidate>${inner}<div class="actions">${buttons}</div></form>`;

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
