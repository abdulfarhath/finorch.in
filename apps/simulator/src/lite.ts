// M12 test bed (J1 / J3 / J4): a SHORT synthetic portal flow at /lite/*, next to the REG-01-like flow of server.ts.
//   /lite/login   user name + password + captcha (no OTP)          test values: SIM in pages.ts
//   /lite/step/1  business details   (Step 1 of 3, Next)
//   /lite/step/2  address            (Step 2 of 3, Back / Next)
//   /lite/step/3  contact            (Step 3 of 3, Back / Next)
//   /lite/submit  review + confirm box + the final "Submit" button (R4: the user's gate, or J3 "Click Submit?" Yes)
//   /lite/result  reference number
//   /lite/returns, /lite/upload, /lite/download/*  file work (lite-files.ts, feature #8)
// Synthetic only: never a real portal, never real data. Values live in memory with the session cookie (server.ts).
import { zEmail, zMobile, zPan, zPin } from "@orchesh/shared";
import { type FileState, fileRoute } from "./lite-files.ts";
import { LOGIN, SIM, STATES, button, captchaHtml, esc, fieldsHtml, form, layout, notice, validate, type Field } from "./pages.ts";

type LiteOut = { html: string; status?: number } | { go: string } | { download: { name: string; type: string; bytes: Buffer } };

interface Lite {
  user: boolean;
  data: Record<string, string>;
  /** Steps saved with Next (1..3). */
  done: Set<number>;
  /** Set once the application is submitted; the steps are then closed. */
  ref?: string;
  /** Feature #8 file pages (lite-files.ts). */
  files: FileState;
}

/** Lite state per simulator session (the session object is the key, so it goes with the cookie). */
const states = new WeakMap<object, Lite>();
const liteOf = (s: object): Lite => {
  let l = states.get(s);
  if (!l) states.set(s, (l = { user: false, data: {}, done: new Set(), files: {} }));
  return l;
};

const ok = (z: { safeParse(v: unknown): { success: boolean } }) => (v: string) => z.safeParse(v).success;

const STEPS: readonly { title: string; fields: readonly Field[] }[] = [
  {
    title: "Business details",
    fields: [
      { name: "legal_name", label: "Legal name of the business", required: true },
      { name: "pan", label: "PAN", required: true, valid: ok(zPan), msg: "Enter a valid PAN (format AAAAA9999A)" },
      { name: "state", label: "State", required: true, kind: "select", options: Object.keys(STATES) },
    ],
  },
  {
    title: "Address",
    fields: [
      { name: "address_line", label: "Building and street", required: true },
      { name: "city", label: "City", required: true },
      { name: "pin", label: "PIN code", required: true, valid: ok(zPin), msg: "Enter a valid 6-digit PIN code" },
    ],
  },
  {
    title: "Contact",
    fields: [
      { name: "email", label: "Email address", required: true, kind: "email", valid: ok(zEmail), msg: "Enter a valid email address" },
      { name: "mobile", label: "Mobile number", required: true, kind: "tel", valid: ok(zMobile), msg: "Enter a valid 10-digit mobile number" },
    ],
  },
];

const CONFIRM: Field = { name: "confirm", label: "I confirm that the details above are correct.", required: true, kind: "checkbox" };

const go = (to: string): LiteOut => ({ go: to });
const page = (title: string, main: string): LiteOut => ({
  html: layout(title, `${main}<p class="sim-notice"><a href="/lite/logout">Logout</a> · <a href="/lite/reset">Start again</a></p>`),
});
const stepNav = (n: number) => `<p class="hint" aria-label="Progress">Step ${n} of ${STEPS.length}</p>`;
/** The next page the user may open: the first step not saved, else the submit page. */
const nextOf = (l: Lite) => {
  for (let i = 1; i <= STEPS.length; i++) if (!l.done.has(i)) return `/lite/step/${i}`;
  return "/lite/submit";
};

function login(l: Lite, post: boolean, body: URLSearchParams): LiteOut {
  const errors: Record<string, string> = {};
  let captchaErr: string | undefined;
  if (post) {
    const { values, errors: e } = validate(LOGIN, body, {});
    Object.assign(errors, e);
    if (!e.username && !e.password && (values.username !== SIM.username || values.password !== SIM.password))
      errors.password = "Invalid user name or password. Please try again.";
    if ((body.get("captcha") ?? "").trim().toUpperCase() !== SIM.captcha) captchaErr = "Enter the characters shown in the image";
    if (!Object.keys(errors).length && !captchaErr) {
      l.user = true;
      return go(l.ref ? "/lite/result" : nextOf(l));
    }
  }
  const user = { username: post ? (body.get("username") ?? "") : "" }; // the password is never echoed
  return page("Sign in", notice("Test portal. Use the test user name and password only.") +
    form(fieldsHtml(LOGIN, user, errors) + captchaHtml(captchaErr), button("Sign in")));
}

function step(l: Lite, n: number, post: boolean, body: URLSearchParams): LiteOut {
  const s = STEPS[n - 1]!;
  // Steps go in order: a later step opens only after the earlier ones are saved.
  for (let i = 1; i < n; i++) if (!l.done.has(i)) return go(`/lite/step/${i}`);
  let errors: Record<string, string> = {};
  if (post) {
    const { values, errors: e } = validate(s.fields, body, l.data);
    Object.assign(l.data, values);
    errors = e;
    if (!Object.keys(e).length) {
      l.done.add(n);
      return go(n < STEPS.length ? `/lite/step/${n + 1}` : "/lite/submit");
    }
    l.done.delete(n);
  }
  const back = n > 1 ? `<a href="/lite/step/${n - 1}">Back</a>` : "";
  return page(s.title, stepNav(n) + form(fieldsHtml(s.fields, l.data, errors), back + button("Next")));
}

function submit(l: Lite, post: boolean, body: URLSearchParams): LiteOut {
  const missing = nextOf(l);
  if (missing !== "/lite/submit") return go(missing);
  let error: string | undefined;
  if (post) {
    if (body.get(CONFIRM.name) === "on") {
      l.ref = `LITE${String(Math.floor(100000 + Math.random() * 900000))}`;
      return go("/lite/result");
    }
    error = "Please tick this box";
  }
  const rows = STEPS.flatMap((s) => s.fields).map((f) => `<dt>${esc(f.label)}</dt><dd>${esc(l.data[f.name] ?? "")}</dd>`).join("");
  return page("Review and submit",
    `<dl>${rows}</dl><p><a href="/lite/step/1">Edit details</a></p>` +
    form(fieldsHtml([CONFIRM], { confirm: post ? (body.get(CONFIRM.name) ?? "") : "" }, error ? { confirm: error } : {}), button("Submit")));
}

/** /lite/* pages. `s` is the simulator session (its object only keys the lite state). */
export function liteRoute(
  s: object, path: string, post: boolean, body: URLSearchParams,
  uploads: ReadonlyMap<string, { name: string; bytes: Buffer }> = new Map(), q: URLSearchParams = new URLSearchParams(),
): LiteOut {
  const l = liteOf(s);
  if (path === "/lite/reset") {
    states.set(s, { user: false, data: {}, done: new Set(), files: {} });
    return go("/lite/login");
  }
  if (path === "/lite/logout") {
    l.user = false;
    return go("/lite/login");
  }
  if (path === "/lite/login") return login(l, post, body);
  if (!l.user) return go("/lite/login");
  if (path === "/lite" || path === "/lite/") return go(l.ref ? "/lite/result" : nextOf(l));
  // Feature #8: file pages (download / upload) work before and after the application is submitted.
  const filePage = fileRoute(l.files, path, post, body, uploads, q, (t, m) => page(t, m) as never);
  if (filePage) return filePage;
  if (l.ref && path !== "/lite/result") return go("/lite/result"); // submitted: the form is closed
  if (path === "/lite/result") {
    if (!l.ref) return go(nextOf(l));
    return page("Application submitted", `<p role="status">Your application is submitted.</p><p>Reference number: <strong>${esc(l.ref)}</strong></p>`);
  }
  if (path === "/lite/submit") return submit(l, post, body);
  const m = /^\/lite\/step\/([1-9])$/.exec(path);
  const n = m ? Number(m[1]) : 0;
  if (n >= 1 && n <= STEPS.length) return step(l, n, post, body);
  return { html: layout("Not found", "<p>This page does not exist.</p>"), status: 404 };
}
