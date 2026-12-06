// Walks every simulator portal page state with canary values (B7), the way a user would: login, Part A, TRN, each Part B
// tab (empty, field errors, saved), review, submit and the gate pages. Shared by `sigs.ts` (page signatures) and
// `bench/snapshot-reach.ts` (snapshot reach). Needs the simulator up: `pnpm sim` (SIM_PORT picks the port).
import { simClient } from "./clients.ts";
import { PART_A, SIM, TABS, promoterRow, type Field } from "./pages.ts";

export const BASE = `http://localhost:${process.env.SIM_PORT ?? 4000}`;

/**
 * Called with each page state's HTML; returns its page signature. `key` names the page state group when one URL has
 * two signatures (promoters with and without saved rows).
 */
export type See = (path: string, html: string, state?: string, key?: string) => string;

// canary3 (a partnership) has 3 promoter rows, so every promoter page state is walked with valid values.
const client = simClient("canary3")!;

/** Synthetic upload: only the bytes the simulator's type check reads (JPEG or PDF magic) plus filler. */
const sample = (f: Field) => f.jpegOnly
  ? new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "synthetic"], "sample.jpg")
  : new File(["%PDF-1.4\n% synthetic\n"], "sample.pdf");

/** Valid values for a field list (multipart): canary values for bound fields, fixed dummies for other required fields. */
function fill(fields: readonly Field[], more: Record<string, string> = {}): FormData {
  const b = new FormData();
  for (const [k, v] of Object.entries(more)) b.set(k, v);
  for (const f of fields) {
    if (f.kind === "file") {
      if (f.required) b.set(f.name, sample(f));
      continue;
    }
    const v = f.bind ? client[f.bind]
      : !f.required ? ""
      : f.options ? f.options[0]!
      : f.kind === "checkbox" ? "on"
      : f.kind === "date" ? "2020-01-01"
      : "Test";
    if (v) b.set(f.name, v);
  }
  return b;
}

const form = (o: Record<string, string>) => new URLSearchParams(o);

/** Walks every page state, calling `see` on each; `problem` gets walk-level mismatches (promoter signatures). */
export async function walkPages(see: See, problem: (msg: string) => void): Promise<void> {
  let cookie = "";
  const firstSig = new Map<string, string>();
  const look: See = (path, html, state, key = path) => {
    const sig = see(path, html, state, key);
    if (!firstSig.has(key)) firstSig.set(key, sig);
    return sig;
  };

  /** One request, redirects not followed. Returns the redirect target or the page HTML. */
  async function hit(path: string, body?: URLSearchParams | FormData): Promise<{ go?: string; html: string }> {
    const res = await fetch(BASE + path, { method: body ? "POST" : "GET", body, redirect: "manual", headers: { cookie } });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0]!;
    return { go: res.headers.get("location") ?? undefined, html: await res.text() };
  }

  async function get(path: string, state?: string): Promise<string> {
    const r = await hit(path);
    if (r.go) throw new Error(`GET ${path} redirects to ${r.go}`);
    look(path, r.html, state);
    return r.html;
  }

  /** Posts a form that must be accepted; returns the redirect target. */
  async function post(path: string, body: URLSearchParams | FormData): Promise<string> {
    const r = await hit(path, body);
    if (!r.go) throw new Error(`POST ${path} was not accepted`); // no page text: it echoes posted values
    return r.go;
  }

  await hit("/sim/reset");
  await get("/");
  await get("/login");
  look("/login", (await hit("/login", form({}))).html, "field errors");
  await post("/login", form({ username: SIM.username, password: SIM.password, captcha: SIM.captcha }));
  await get("/login/otp");
  await post("/login/otp", form({ otp: SIM.otp }));
  await get("/dashboard");

  await get("/registration/partA");
  look("/registration/partA", (await hit("/registration/partA", form({}))).html, "field errors");
  await post("/registration/partA", fill(PART_A, { captcha: SIM.captcha }));
  await get("/registration/partA/otp");
  await post("/registration/partA/otp", form({ mobile_otp: SIM.otp, email_otp: SIM.otp }));
  const trn = /<strong>([^<]+)<\/strong>/.exec(await get("/registration/partA/trn"))?.[1] ?? "";

  await get("/registration/trn");
  await post("/registration/trn", form({ trn, captcha: SIM.captcha }));
  await get("/registration/trn/otp");
  await post("/registration/trn/otp", form({ otp: SIM.otp }));
  await get("/registration/applications");

  for (const t of TABS) {
    const path = `/registration/partB/${t.id}`;
    await get(path);
    look(path, (await hit(path, form({ action: "save" }))).html, "field errors");
    if (t.id === "promoters") {
      // Entry form + list of saved rows (the portal's shape): no saved row = one signature, 1..n saved rows = another.
      const saved = `${path} (saved rows)`;
      await post(path, fill(promoterRow(1), { action: "add" }));
      const one = look(path, (await hit(path)).html, "1 saved row", saved);
      if (one === firstSig.get(path)) problem(`${path}: saved rows keep the no-row signature (README says they differ)`);
      look(path, (await hit(path, form({ action: "add" }))).html, "row 2 field errors", saved);
      await post(path, fill(promoterRow(2), { action: "add" }));
      look(path, (await hit(path)).html, "2 saved rows", saved);
      await post(path, form({ action: "edit_1" }));
      look(path, (await hit(path)).html, "editing row 1", saved);
      await post(path, fill(promoterRow(1), { action: "add" })); // row 1 saved again; the form opens a new row 3
      await post(path, fill(promoterRow(3), { action: "save" }));
      continue;
    }
    await post(path, fill(t.fields, { action: "save" }));
  }
  for (const t of TABS) {
    const path = `/registration/partB/${t.id}`;
    if (t.id === "promoters") look(path, (await hit(path)).html, "saved and filled", `${path} (saved rows)`);
    else await get(path, "saved and filled");
  }

  await get("/registration/review");
  await get("/registration/submit");
  look("/registration/submit", (await hit("/registration/submit", form({ via: "EVC" }))).html, "declaration not ticked");
  await post("/registration/submit", form({ declaration: "on", via: "EVC" }));
  await get("/registration/submit/dsc");
  await get("/registration/submit/evc");
  await post("/registration/submit/evc", form({ evc: SIM.otp }));
  await get("/registration/aadhaar");
  await post("/registration/aadhaar", form({ aadhaar_otp: SIM.otp }));
  await get("/registration/gsk");
  look("/registration/gsk", (await hit("/registration/gsk", form({}))).html, "field errors");
  await post("/registration/gsk", form({ gsk_centre: "GSK 1 - Synthetic Centre North", gsk_slot: "Morning (10:00 to 13:00)" }));
  await get("/registration/ack");
}
