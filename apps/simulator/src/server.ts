// B8.1 portal simulator (docs/08 §2): synthetic GST REG-01-like flow on http://localhost:SIM_PORT.
// node:http + HTML strings, no framework. One in-memory session per cookie (uploads included, no disk). Gates (login, captcha,
// OTP, declaration + final submit, DSC, EVC, Aadhaar authentication, GSK appointment) are real controls the extension's
// gate detector catches (R1). The Aadhaar and GSK pages are synthetic stand-ins (the portal sends an authentication link
// and books the biometric visit on its own site); they say so on the page.
// Built, never run by the builder (R15, B3). Run: `pnpm sim`.
import { randomUUID } from "node:crypto";
import { chatFixture, mailFixture } from "./fixtures/index.ts";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { prefillAll, promoterCount, simClient } from "./clients.ts";
import { delayMs, driftFields, driftHtml, parseDrift, type DriftConfig } from "./drift.ts";
import { liteRoute } from "./lite.ts";
import {
  DECLARATION, LOGIN, MAX_PROMOTERS, PART_A, PROMOTER_BASE, SIM, STATES, TABS,
  button, captchaHtml, esc, fieldHtml, fieldsHtml, form, layout, notice, otpHtml, promoterRow, promoterRows, tabsNav, validate,
  type Field, type Tab, type TabId, type Upload,
} from "./pages.ts";

interface Session {
  id: string;
  drift: DriftConfig;
  /** Form values by field name (synthetic only). Captcha, OTP and password are checked, never kept. */
  data: Record<string, string>;
  /** Accepted uploads by field name. Memory only, gone with the session; never written to disk or logged. */
  files: Map<string, Upload>;
  /** Promoter rows saved with "Add New" or "Save & Continue". */
  promoters: number;
  /** Row number shown in the promoter entry form (promoters + 1 = a new row). */
  editing: number;
  saved: Set<TabId>;
  /** Which OTP page is open. */
  pending?: "login" | "partA" | "trn";
  /** Signed in with username + password + OTP. */
  user: boolean;
  /** Signed in to the application with TRN + OTP (Part B, review, submit). */
  authed: boolean;
  trn?: string;
  arn?: string;
  /** After submit: Aadhaar authentication done, then the GSK appointment booked (synthetic pages). */
  aadhaar: boolean;
  gsk: boolean;
  /** Successful Part B saves; drives session_expire_at_step_n and captcha_mid_flow. */
  steps: number;
  /** Page loads; drives slow_200ms_5s. */
  hits: number;
  expired: boolean;
  captchaMid: boolean;
  /** Page to resume after a login or captcha interruption (resume at last confirmed step). */
  next?: string;
}

type Out = { html: string; status?: number } | { go: string } | { file: Upload } | { download: { name: string; type: string; bytes: Buffer } };
/** A posted form: text fields, plus the files of a multipart post (empty file inputs left out). */
interface Posted { body: URLSearchParams; uploads: Map<string, { name: string; bytes: Buffer }> }
const NO_POST: Posted = { body: new URLSearchParams(), uploads: new Map() };

const COOKIE = "SIMSESSID";
// shortcut: sessions live in memory with no expiry or cap — upgrade: TTL sweep + max session count
const sessions = new Map<string, Session>();
let seq = 0;

function newSession(res: ServerResponse): Session {
  const s: Session = {
    id: randomUUID(), drift: parseDrift(process.env.SIM_DRIFT), data: {}, files: new Map(), promoters: 0, editing: 1, saved: new Set(),
    user: false, authed: false, aadhaar: false, gsk: false, steps: 0, hits: 0, expired: false, captchaMid: false,
  };
  sessions.set(s.id, s);
  res.setHeader("Set-Cookie", `${COOKIE}=${s.id}; Path=/; HttpOnly; SameSite=Lax`);
  return s;
}

function sessionOf(req: IncomingMessage, res: ServerResponse): Session {
  const id = /(?:^|;\s*)SIMSESSID=([0-9a-f-]{36})/.exec(req.headers.cookie ?? "")?.[1];
  return (id && sessions.get(id)) || newSession(res);
}

/** Whole-post cap. Above the per-file limits of pages.ts, so a too-large file gets the field error, not a 500. */
const MAX_BODY = 12_000_000; // lite upload allows 10 MB (lite-files.ts)

async function readBody(req: IncomingMessage): Promise<Posted> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new Error("body too large");
    chunks.push(c as Buffer);
  }
  const raw = Buffer.concat(chunks);
  const type = req.headers["content-type"] ?? "";
  if (!type.startsWith("multipart/form-data")) return { body: new URLSearchParams(raw.toString("utf8")), uploads: new Map() };
  // The platform parses multipart (Request.formData); no parser dependency.
  const fd = await new Request("http://localhost/", { method: "POST", headers: { "content-type": type }, body: raw }).formData();
  const out: Posted = { body: new URLSearchParams(), uploads: new Map() };
  for (const [k, v] of fd) {
    if (typeof v === "string") out.body.append(k, v);
    else if (v.size) out.uploads.set(k, { name: v.name, bytes: Buffer.from(await v.arrayBuffer()) });
  }
  return out;
}

const go = (to: string): Out => ({ go: to });
const page = (s: Session, title: string, main: string, kind?: "form" | "app"): Out => ({ html: layout(title, main, driftHtml(s.drift, kind)) });
const notFound = (): Out => ({ html: layout("Page not found", `<p><a href="/">Back to home</a></p>`), status: 404 });

const yymm = () => new Date().toISOString().slice(2, 7).replace("-", "");
const newTrn = () => `${yymm()}${String(++seq).padStart(9, "0")}TRN`;
const newArn = (s: Session) => `AA${STATES[s.data.state ?? ""]?.code ?? "00"}${yymm()}${String(++seq).padStart(7, "0")}Z`;

// ---------- home + user login (username, password, captcha, OTP) ----------

const home = (s: Session): Out =>
  page(s, "Registration", `<p>Apply for a new GST registration (Form GST REG-01).</p>
<ul><li><a href="/registration/partA">New Registration</a></li>
<li><a href="/registration/trn">Temporary Reference Number (TRN) login</a></li>
<li><a href="/login">Login</a> (registered users)</li></ul>`);

function login(s: Session, post: boolean, body: URLSearchParams): Out {
  const errors: Record<string, string> = {};
  let captchaErr: string | undefined;
  if (post) {
    const { values, errors: e } = validate(LOGIN, body, {});
    Object.assign(errors, e);
    if (!e.username && !e.password && (values.username !== SIM.username || values.password !== SIM.password))
      errors.password = "Invalid Username or Password. Please try again.";
    if ((body.get("captcha") ?? "").trim().toUpperCase() !== SIM.captcha) captchaErr = "Enter valid Letters shown in the image";
    if (!Object.keys(errors).length && !captchaErr) {
      s.data.username = values.username!;
      s.pending = "login";
      return go("/login/otp");
    }
  }
  const user = { username: post ? (body.get("username") ?? "") : "" };
  return page(s, "Login", form(fieldsHtml(LOGIN, user, errors) + captchaHtml(captchaErr), button("LOGIN")));
}

function loginOtp(s: Session, post: boolean, body: URLSearchParams): Out {
  if (s.pending !== "login") return go("/login");
  let err: string | undefined;
  if (post) {
    if ((body.get("otp") ?? "").trim() === SIM.otp) {
      s.pending = undefined;
      s.user = true;
      return go("/dashboard");
    }
    err = "Invalid OTP. Please enter the correct OTP.";
  }
  return page(s, "OTP Verification", notice("An OTP has been sent to your registered mobile number and email address.") +
    form(otpHtml("otp", "Enter OTP", err), button("Verify")));
}

const dashboard = (s: Session): Out =>
  s.user
    ? page(s, "Dashboard", `<p>Welcome. You are logged in.</p><ul><li><a href="/registration/partA">New Registration</a></li>
<li><a href="/registration/trn">My Saved Applications (TRN login)</a></li><li><a href="/logout">Logout</a></li></ul>`)
    : go("/login");

// ---------- Part A -> OTP -> TRN ----------

function partA(s: Session, post: boolean, body: URLSearchParams): Out {
  if (s.trn) return go("/registration/partA/trn");
  const fields = driftFields(PART_A, s.drift, "partA");
  let errors: Record<string, string> = {};
  let captchaErr: string | undefined;
  if (post) {
    const r = validate(fields, body, s.data);
    Object.assign(s.data, r.values);
    errors = r.errors;
    if ((body.get("captcha") ?? "").trim().toUpperCase() !== SIM.captcha) captchaErr = "Enter valid Letters shown in the image";
    if (!Object.keys(errors).length && !captchaErr) {
      s.pending = "partA";
      return go("/registration/partA/otp");
    }
  }
  return page(s, "New Registration - Part A", `<p>Form GST REG-01. Fields marked * are mandatory.</p>` +
    form(fieldsHtml(fields, s.data, errors) + captchaHtml(captchaErr), button("Proceed")), "form");
}

function partAOtp(s: Session, post: boolean, body: URLSearchParams): Out {
  if (s.pending !== "partA") return go("/registration/partA");
  const errors: Record<string, string> = {};
  if (post) {
    if ((body.get("mobile_otp") ?? "").trim() !== SIM.otp) errors.mobile_otp = "Invalid Mobile OTP";
    if ((body.get("email_otp") ?? "").trim() !== SIM.otp) errors.email_otp = "Invalid Email OTP";
    if (!Object.keys(errors).length) {
      s.pending = undefined;
      s.trn = newTrn();
      return go("/registration/partA/trn");
    }
  }
  return page(s, "Verify OTP", notice("Separate OTPs have been sent to your mobile number and email address. They are valid for 10 minutes.") +
    form(otpHtml("mobile_otp", "Mobile OTP", errors.mobile_otp) + otpHtml("email_otp", "Email OTP", errors.email_otp), button("Proceed")));
}

const trnIssued = (s: Session): Out =>
  s.trn
    ? page(s, "Temporary Reference Number (TRN) Generated", `<p>You have successfully submitted Part A of the registration application.</p>
<p>Your Temporary Reference Number (TRN) is <strong>${esc(s.trn)}</strong>. Complete Part B within 15 days.</p>
<p><a href="/registration/trn">Proceed</a></p>`)
    : go("/registration/partA");

// ---------- TRN login -> OTP -> saved applications ----------

function trnLogin(s: Session, post: boolean, body: URLSearchParams): Out {
  let trnErr: string | undefined;
  let captchaErr: string | undefined;
  const typed = (body.get("trn") ?? "").trim().toUpperCase();
  if (post) {
    // shortcut: a TRN is valid only in the session that made it — upgrade: global TRN -> application map
    if (!s.trn || typed !== s.trn) trnErr = "Enter a valid Temporary Reference Number (TRN)";
    if ((body.get("captcha") ?? "").trim().toUpperCase() !== SIM.captcha) captchaErr = "Enter valid Letters shown in the image";
    if (!trnErr && !captchaErr) {
      s.pending = "trn";
      return go("/registration/trn/otp");
    }
  }
  const f: Field = { name: "trn", label: "Temporary Reference Number (TRN)", required: true };
  return page(s, "TRN Login", (s.expired && !s.authed ? notice("Your session has expired. Please login again.") : "") +
    form(fieldHtml(f, typed, trnErr) + captchaHtml(captchaErr), button("Proceed")));
}

function trnOtp(s: Session, post: boolean, body: URLSearchParams): Out {
  if (s.pending !== "trn") return go("/registration/trn");
  let err: string | undefined;
  if (post) {
    if ((body.get("otp") ?? "").trim() === SIM.otp) {
      s.pending = undefined;
      s.authed = true;
      const to = s.next ?? "/registration/applications";
      s.next = undefined;
      return go(to);
    }
    err = "Invalid OTP. Please enter the correct OTP.";
  }
  return page(s, "Verify OTP", notice("An OTP has been sent to the mobile number and email address given in Part A.") +
    form(otpHtml("otp", "Mobile / Email OTP", err), button("Proceed")));
}

/** Guard for application pages: TRN needed, then a TRN login; session_expire drift strikes here. */
function appGuard(s: Session, path: string): Out | undefined {
  if (!s.trn) return go("/registration/partA");
  if (s.drift.on.has("session_expire_at_step_n") && !s.expired && s.steps >= s.drift.expireAtStep) {
    s.expired = true;
    s.authed = false;
  }
  if (!s.authed) {
    s.next = path;
    return go("/registration/trn");
  }
  if (s.arn && path !== afterSubmit(s) && !path.startsWith("/registration/file/")) return go(afterSubmit(s));
  return undefined;
}

/** Where a submitted application goes next: Aadhaar authentication, then the GSK appointment, then the acknowledgement. */
const afterSubmit = (s: Session) => (!s.aadhaar ? "/registration/aadhaar" : !s.gsk ? "/registration/gsk" : "/registration/ack");

const applications = (s: Session): Out =>
  appGuard(s, "/registration/applications") ??
  page(s, "My Saved Applications", `<table><thead><tr><th scope="col">TRN</th><th scope="col">Form No.</th><th scope="col">Form Description</th><th scope="col">Status</th><th scope="col">Action</th></tr></thead>
<tbody><tr><td>${esc(s.trn!)}</td><td>GST REG-01</td><td>Application for New Registration</td><td>Draft</td><td><a href="/registration/partB/business">Edit application</a></td></tr></tbody></table>`);

// ---------- Part B tabs ----------

/** Saved promoter rows (review page). */
const rowsOf = (s: Session) => promoterRows(s.promoters).map((r) => driftFields(r, s.drift, "promoters"));
/** The promoter entry form: one row, as on the portal (saved rows are listed above it). */
const entryOf = (s: Session) => driftFields(promoterRow(s.editing), s.drift, "promoters");
const tabFields = (s: Session, tab: Tab): Field[] => (tab.id === "promoters" ? rowsOf(s).flat() : driftFields(tab.fields, s.drift, tab.id));

/**
 * Saved promoters as a table. Every row has the same "Edit" / "Delete" buttons (the row is named through
 * aria-describedby), so the page signature is one for 1..10 saved rows and another for none.
 */
const savedTable = (s: Session) =>
  s.promoters === 0 ? "" : `<h2>List of Promoter / Partners</h2><table><thead><tr><th scope="col">Sr. No.</th><th scope="col">Name</th><th scope="col">Designation</th><th scope="col">Action</th></tr></thead><tbody>${
    Array.from({ length: s.promoters }, (_, i) => {
      const n = i + 1;
      const name = [s.data[`p${n}_first_name`], s.data[`p${n}_last_name`]].filter(Boolean).join(" ");
      return `<tr><td>${n}</td><td id="pr_${n}">${esc(name)}</td><td>${esc(s.data[`p${n}_designation`] ?? "")}</td><td>${
        `<button type="submit" form="promoters" name="action" value="edit_${n}" aria-describedby="pr_${n}">Edit</button> `}${
        `<button type="submit" form="promoters" name="action" value="del_${n}" aria-describedby="pr_${n}">Delete</button>`}</td></tr>`;
    }).join("")}</tbody></table>`;

function tabPage(s: Session, tab: Tab, errors: Record<string, string>): Out {
  const i = TABS.indexOf(tab);
  const back = i > 0 ? `<a href="/registration/partB/${TABS[i - 1]!.id}">Back</a>` : "";
  let inner: string;
  let body: string;
  let buttons = back + button("Save & Continue", "action", "save");
  if (tab.id === "promoters") {
    inner = `<fieldset><legend><h2>Promoter / Partner ${s.editing}</h2></legend>${fieldsHtml(entryOf(s), s.data, errors)}</fieldset>`;
    if (Math.max(s.promoters, s.editing) < MAX_PROMOTERS) buttons = button("Add New", "action", "add") + buttons;
    body = savedTable(s) + form(inner, buttons).replace("<form ", `<form id="promoters" `);
  } else {
    inner = fieldsHtml(tabFields(s, tab), s.data, errors);
    body = form(inner, buttons);
  }
  const head = tab.id === "business"
    ? `<p>Legal Name of the Business: <strong>${esc(s.data.legal_name ?? "")}</strong></p><p>Permanent Account Number (PAN): <strong>${esc(s.data.pan ?? "")}</strong></p><p>Name of the State: <strong>${esc(s.data.state ?? "")}</strong></p>`
    : "";
  return page(s, tab.title, tabsNav(tab.id, s.saved) + `<p>TRN: ${esc(s.trn!)}</p>` + head + body, "app");
}

const clearRow = (s: Session, n: number) => {
  for (const b of PROMOTER_BASE) {
    delete s.data[`p${n}_${b}`];
    s.files.delete(`p${n}_${b}`);
  }
};

/**
 * Promoter tab posts. "Add New" and "Save & Continue" check and save the entry row; "Save & Continue" on an empty new
 * row after saved rows just moves on. "Edit n" opens row n; "Delete n" removes it. Returns undefined when the tab is
 * saved and the caller moves to the next tab.
 */
function promoterPost(s: Session, action: string, { body, uploads }: Posted): Out | undefined {
  const entry = entryOf(s);
  const edit = Number(/^edit_(\d+)$/.exec(action)?.[1]);
  const del = Number(/^del_(\d+)$/.exec(action)?.[1]);
  if (edit >= 1 && edit <= s.promoters) {
    if (s.editing > s.promoters) clearRow(s, s.editing); // an unsaved new row is dropped
    s.editing = edit;
    return go("/registration/partB/promoters");
  }
  if (del >= 1 && del <= s.promoters) {
    if (s.editing > s.promoters) clearRow(s, s.editing);
    for (let r = del; r < s.promoters; r++) for (const b of PROMOTER_BASE) {
      s.data[`p${r}_${b}`] = s.data[`p${r + 1}_${b}`] ?? "";
      const f = s.files.get(`p${r + 1}_${b}`);
      if (f) s.files.set(`p${r}_${b}`, f);
      else s.files.delete(`p${r}_${b}`);
    }
    clearRow(s, s.promoters);
    s.promoters--;
    s.editing = s.promoters + 1;
    s.saved.delete("promoters");
    return go("/registration/partB/promoters");
  }
  const blank = s.editing > s.promoters && entry.every((f) => f.kind === "file" ? !uploads.get(f.name) : !(body.get(f.name) ?? "").trim());
  if (action === "save" && blank && s.promoters > 0) return undefined;
  const r = validate(entry, body, s.data, uploads);
  Object.assign(s.data, r.values);
  for (const [k, f] of r.files) s.files.set(k, f);
  if (Object.keys(r.errors).length) {
    s.saved.delete("promoters");
    return tabPage(s, TABS.find((t) => t.id === "promoters")!, r.errors);
  }
  s.promoters = Math.max(s.promoters, s.editing);
  s.editing = s.promoters + 1;
  if (action === "add") {
    s.saved.delete("promoters");
    return go("/registration/partB/promoters");
  }
  return undefined;
}

function partB(s: Session, id: string, post: boolean, posted: Posted): Out {
  const { body, uploads } = posted;
  const tab = TABS.find((t) => t.id === id);
  if (!tab) return notFound();
  const guard = appGuard(s, `/registration/partB/${tab.id}`);
  if (guard) return guard;
  if (!post) return tabPage(s, tab, {});
  const action = body.get("action") ?? "save";
  if (tab.id === "promoters") {
    const out = promoterPost(s, action, posted);
    if (out) return out;
  } else {
    const { values, errors, files } = validate(tabFields(s, tab), body, s.data, uploads);
    Object.assign(errors, tab.check?.(values));
    Object.assign(s.data, values);
    for (const [k, f] of files) s.files.set(k, f);
    if (Object.keys(errors).length) {
      s.saved.delete(tab.id);
      return tabPage(s, tab, errors);
    }
  }
  s.saved.add(tab.id);
  s.steps++;
  const nextTab = TABS[TABS.indexOf(tab) + 1];
  const next = nextTab ? `/registration/partB/${nextTab.id}` : "/registration/review";
  if (s.drift.on.has("captcha_mid_flow") && !s.captchaMid && s.steps >= 2) {
    s.captchaMid = true;
    s.next = next;
    return go("/registration/captcha-check");
  }
  return go(next);
}

function captchaCheck(s: Session, post: boolean, body: URLSearchParams): Out {
  let err: string | undefined;
  if (post) {
    if ((body.get("captcha") ?? "").trim().toUpperCase() === SIM.captcha) {
      const to = s.next ?? "/registration/review";
      s.next = undefined;
      return go(to);
    }
    err = "Enter valid Letters shown in the image";
  }
  return page(s, "Security Check", notice("Please verify that you are not a robot to continue.") + form(captchaHtml(err), button("Continue")));
}

// ---------- review -> submit (DSC / EVC) -> ARN ----------

const show = (f: Field, v: string) => (!v ? "-" : f.kind === "checkbox" ? "Yes" : v.replaceAll("|", ", "));
/** Review cell of an upload: file name, type, size and a link that opens the file held in this session. */
const showFile = (f: Field, u: Upload) =>
  `${esc(u.name)} (${u.type === "image/jpeg" ? "JPEG" : "PDF"}, ${Math.ceil(u.bytes.length / 1024)} KB) <a href="/registration/file/${f.name}">View ${esc(f.label)}</a>`;

function review(s: Session): Out {
  const guard = appGuard(s, "/registration/review");
  if (guard) return guard;
  const missing = TABS.filter((t) => !s.saved.has(t.id));
  const sections = TABS.map((t) => `<section><h2>${esc(t.title)}</h2><dl>${tabFields(s, t)
    .map((f) => `<dt>${esc(f.label)}</dt><dd>${s.files.has(f.name) ? showFile(f, s.files.get(f.name)!) : esc(show(f, s.data[f.name] ?? ""))}</dd>`)
    .join("")}</dl><p><a href="/registration/partB/${t.id}">Edit ${esc(t.title)}</a></p></section>`).join("");
  const top = missing.length
    ? `<div class="field_error error-msg" role="alert">Complete these sections before you submit: ${missing.map((t) => esc(t.title)).join(", ")}.</div>`
    : `<form method="get" action="/registration/submit">${button("Proceed")}</form>`;
  return page(s, "Review Application", tabsNav("review", s.saved) + top + sections, "app");
}

/** Last step: the declaration and the signing choice. Both are the human's (R1): the declaration guards the buttons. */
function submit(s: Session, post: boolean, body: URLSearchParams): Out {
  const guard = appGuard(s, "/registration/submit");
  if (guard) return guard;
  if (TABS.some((t) => !s.saved.has(t.id))) return go("/registration/review");
  let errors: Record<string, string> = {};
  if (post) {
    const r = validate([DECLARATION], body, {});
    errors = r.errors;
    s.data.declaration = r.values.declaration ?? "";
    const via = body.get("via");
    if (!errors.declaration && via === "DSC") return go("/registration/submit/dsc");
    if (!errors.declaration && via === "EVC") return go("/registration/submit/evc");
  }
  return page(s, "Submit Application", `<p>Choose how the authorized signatory signs the application. The signatory signs it personally.</p>` +
    form(fieldHtml(DECLARATION, s.data.declaration ?? "", errors.declaration), button("Submit with DSC", "via", "DSC") + button("Submit with EVC", "via", "EVC")));
}

function submitDsc(s: Session, post: boolean, body: URLSearchParams): Out {
  const guard = appGuard(s, "/registration/submit/dsc");
  if (guard) return guard;
  if (TABS.some((t) => !s.saved.has(t.id))) return go("/registration/review");
  const f: Field = { name: "certificate", label: "Select Certificate", kind: "select", required: true, options: ["SIMULATED TEST CERTIFICATE (Class 3)"] };
  let err: string | undefined;
  if (post) {
    if (validate([f], body, {}).errors.certificate) err = "Select the DSC certificate";
    else {
      s.arn = newArn(s);
      return go(afterSubmit(s));
    }
  }
  return page(s, "Submit with DSC", notice("Make sure emSigner is running and the DSC token is plugged in.") +
    form(fieldHtml(f, "", err), button("Sign")));
}

function submitEvc(s: Session, post: boolean, body: URLSearchParams): Out {
  const guard = appGuard(s, "/registration/submit/evc");
  if (guard) return guard;
  if (TABS.some((t) => !s.saved.has(t.id))) return go("/registration/review");
  let err: string | undefined;
  if (post) {
    if ((body.get("evc") ?? "").trim() === SIM.otp) {
      s.arn = newArn(s);
      return go(afterSubmit(s));
    }
    err = "Invalid EVC. Please enter the correct EVC.";
  }
  return page(s, "Submit with EVC", notice("An EVC has been sent to the mobile number of the authorized signatory.") +
    form(otpHtml("evc", "EVC (OTP sent to the registered mobile)", err), button("Validate EVC")));
}

const SYNTHETIC = notice("SIMULATOR: synthetic stand-in page. The real portal does this step on its own site. Never enter real data.");

/** Aadhaar authentication of the promoters and signatory after submit (docs/04 §6): an AADHAAR gate, the human's (R1). */
function aadhaarAuth(s: Session, post: boolean, body: URLSearchParams): Out {
  const guard = appGuard(s, "/registration/aadhaar");
  if (guard) return guard;
  let err: string | undefined;
  if (post) {
    if ((body.get("aadhaar_otp") ?? "").trim() === SIM.otp) {
      s.aadhaar = true;
      return go(afterSubmit(s));
    }
    err = "Invalid Aadhaar OTP. Please enter the correct OTP.";
  }
  return page(s, "Aadhaar Authentication", SYNTHETIC + notice("An OTP has been sent to the Aadhaar-linked mobile number of the authorized signatory.") +
    form(otpHtml("aadhaar_otp", "Aadhaar OTP", err), button("Authenticate with Aadhaar")));
}

const GSK_CENTRES = ["GSK 1 - Synthetic Centre North", "GSK 2 - Synthetic Centre South"];
const GSK_SLOTS = ["Morning (10:00 to 13:00)", "Afternoon (14:00 to 17:00)"];

/** GST Suvidha Kendra appointment for the biometric visit (15 days, docs/04 §6): a GSK gate, the human's (R1). */
function gskBook(s: Session, post: boolean, body: URLSearchParams): Out {
  const guard = appGuard(s, "/registration/gsk");
  if (guard) return guard;
  const fields: Field[] = [
    { name: "gsk_centre", label: "GST Suvidha Kendra (GSK)", kind: "select", required: true, options: GSK_CENTRES },
    { name: "gsk_slot", label: "Appointment slot", kind: "select", required: true, options: GSK_SLOTS },
  ];
  let errors: Record<string, string> = {};
  if (post) {
    const r = validate(fields, body, {});
    errors = r.errors;
    if (!Object.keys(errors).length) {
      s.gsk = true;
      return go(afterSubmit(s));
    }
  }
  return page(s, "Book GSK Appointment", SYNTHETIC + notice("Biometric authentication is needed. Visit the chosen GST Suvidha Kendra within 15 days of the application.") +
    form(fieldsHtml(fields, {}, errors), button("Book GSK Appointment")));
}

function ack(s: Session): Out {
  const guard = appGuard(s, "/registration/ack");
  if (guard) return guard;
  if (!s.arn) return go("/registration/review");
  return page(s, "Acknowledgement", `<p>Your application has been submitted successfully.</p>
<p>Application Reference Number (ARN): <strong>${esc(s.arn)}</strong></p><p>TRN: ${esc(s.trn!)}</p>
<p>GSK appointment booked. Visit the GST Suvidha Kendra within 15 days of the application.</p><p><a href="/logout">Logout</a></p>`);
}

/** One uploaded file of this session, for the review page links. */
function uploaded(s: Session, name: string): Out {
  const guard = appGuard(s, "/registration/review");
  if (guard) return guard;
  const file = s.files.get(name);
  return file ? { file } : notFound();
}

// ---------- router ----------

async function route(s: Session, path: string, post: boolean, posted: Posted, q: URLSearchParams): Promise<Out> {
  const { body } = posted;
  if (path === "/lite" || path.startsWith("/lite/")) return liteRoute(s, path, post, body, posted.uploads, q); // M12 short test flow (lite.ts)
  switch (path) {
    case "/": return home(s);
    case "/login": return login(s, post, body);
    case "/login/otp": return loginOtp(s, post, body);
    case "/dashboard": return dashboard(s);
    case "/logout": s.user = false; s.authed = false; return go("/");
    case "/registration/partA": return partA(s, post, body);
    case "/registration/partA/otp": return partAOtp(s, post, body);
    case "/registration/partA/trn": return trnIssued(s);
    case "/registration/trn": return trnLogin(s, post, body);
    case "/registration/trn/otp": return trnOtp(s, post, body);
    case "/registration/applications": return applications(s);
    case "/registration/captcha-check": return captchaCheck(s, post, body);
    case "/registration/review": return review(s);
    case "/registration/submit": return submit(s, post, body);
    case "/registration/submit/dsc": return submitDsc(s, post, body);
    case "/registration/submit/evc": return submitEvc(s, post, body);
    case "/registration/aadhaar": return aadhaarAuth(s, post, body);
    case "/registration/gsk": return gskBook(s, post, body);
    case "/registration/ack": return ack(s);
    // Simulator controls for e2e/eval drivers: fresh session (drift via ?drift=), or a canary client pre-filled up to Part B.
    case "/fixture/mail": return { html: mailFixture() }; // E2E fixture (Gmail compose case), not a portal page
    case "/fixture/chat": return { html: chatFixture() }; // D-click2 fixture (WhatsApp chat list), not a portal page
    case "/sim/reset": return go("/");
    case "/sim/prefill": {
      const c = simClient(q.get("client") ?? "");
      if (!c) return notFound();
      Object.assign(s, {
        data: { ...prefillAll(c), applicant_type: c.applicant_type ?? "Taxpayer" }, files: new Map(), promoters: promoterCount(c), editing: 1, saved: new Set(),
        trn: newTrn(), arn: undefined, aadhaar: false, gsk: false, authed: true, steps: 0, expired: false, captchaMid: false,
      });
      return go("/registration/applications");
    }
  }
  const file = /^\/registration\/file\/(\w+)$/.exec(path);
  if (file) return uploaded(s, file[1]!);
  const m = /^\/registration\/partB\/([a-z]+)$/.exec(path);
  return m ? partB(s, m[1]!, post, posted) : notFound();
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost");
  const post = req.method === "POST";
  if (!post && req.method !== "GET") {
    res.writeHead(405, { Allow: "GET, POST" }).end();
    return;
  }
  const s = url.pathname === "/sim/reset" ? newSession(res) : sessionOf(req, res);
  if (url.searchParams.has("drift")) s.drift = parseDrift(url.searchParams.get("drift") ?? "");
  const out = await route(s, url.pathname, post, post ? await readBody(req) : NO_POST, url.searchParams);
  if ("go" in out) {
    res.writeHead(303, { Location: out.go, "Cache-Control": "no-store" }).end();
    return;
  }
  if ("download" in out) {
    const d = out.download;
    res.writeHead(200, { "Content-Type": d.type, "Content-Length": d.bytes.length, "Content-Disposition": `attachment; filename="${d.name}"`, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" })
      .end(d.bytes);
    return;
  }
  if ("file" in out) {
    // The type comes from the content check in pages.ts, never from the upload's own headers.
    res.writeHead(200, { "Content-Type": out.file.type, "Content-Length": out.file.bytes.length, "Content-Disposition": "inline", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" })
      .end(out.file.bytes);
    return;
  }
  const wait = delayMs(s.drift, s.hits++);
  if (wait) await sleep(wait);
  res.writeHead(out.status ?? 200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(out.html);
}

const port = Number(process.env.SIM_PORT ?? 4000);
createServer((req, res) => {
  handle(req, res).catch(() => {
    if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Simulator error"); // no detail: it could echo posted values
  });
}).listen(port, "localhost", () => {
  console.log(`simulator on http://localhost:${port} (SIM_DRIFT=${process.env.SIM_DRIFT ?? ""})`);
});
