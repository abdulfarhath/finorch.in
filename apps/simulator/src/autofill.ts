// Function-level autofill check of the REG-01 seed skill (packages/db/seed/reg01) on the simulator: for each canary
// client, code walks the client's active recipe steps (`activeSteps`, the `when` evaluation the run loop applies)
// with the real @orchesh/snapshot and @orchesh/resolver (T2 rules; no AI: an AI turn is a failure here) on a jsdom
// DOM of each page. TYPE / SELECT values come from the client profile by bind, checked by the fieldmap validator, as
// swap-in does. A scripted human does the gate steps only: login, captcha, OTP, TRN, the declaration with the
// signing choice, DSC / EVC, Aadhaar and GSK. The portal checks every required field on Save, so a run that reaches
// the acknowledgement proves code filled every non-gate required field.
// Run with the simulator up: `pnpm --filter @orchesh/simulator run autofill [canary1 ...]` (SIM_PORT picks the port).
// Prints step ids, counts and failure classes only, never a value (B7, R2).
/// <reference lib="dom" />
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { FIELD_VALIDATORS, activeSteps, zActOp, zFieldmap, zGates, zRecipe, type Act, type RecipeStep } from "@orchesh/shared";
import { checkExpect, resolve, type CacheStore, type Fingerprint } from "@orchesh/resolver";
import { fromDom, scanGates, snapshot, type DomLike, type Snapshot } from "@orchesh/snapshot";
import { SIM_CLIENTS, simClient, type CanaryClient } from "./clients.ts";
import { SIM } from "./pages.ts";

const BASE = `http://localhost:${process.env.SIM_PORT ?? 4000}`;
const seed = (f: string): unknown => JSON.parse(readFileSync(new URL(`../../../packages/db/seed/reg01/${f}`, import.meta.url), "utf8"));
const recipe = zRecipe.parse(seed("recipe.json"));
const fieldmap = zFieldmap.parse(seed("fieldmap.json"));
const gateAt = new Map(zGates.parse(seed("gates.json")).map((g) => [g.where.step_id, g.kind]));

type El = HTMLInputElement | HTMLSelectElement | HTMLButtonElement | HTMLAnchorElement;

class Session {
  cookie = "";
  path = "/";
  dom!: JSDOM;
  snap!: Snapshot;
  refs: (DomLike | undefined)[] = [];
  files = new Map<string, File>();

  async go(path: string, init?: RequestInit): Promise<void> {
    for (let hop = 0; hop < 6; hop++) {
      const res = await fetch(BASE + path, { ...init, redirect: "manual", headers: { cookie: this.cookie } });
      const set = res.headers.get("set-cookie");
      if (set) this.cookie = set.split(";")[0]!;
      const to = res.headers.get("location");
      if (!to) {
        this.path = new URL(path, BASE).pathname;
        this.load(await res.text());
        return;
      }
      path = to;
      init = undefined;
    }
    throw new Error(`too many redirects from ${path}`);
  }

  load(html: string): void {
    this.dom = new JSDOM(html, { url: BASE + this.path });
    this.files.clear();
    this.look();
  }

  /** Snapshot of the DOM as it is now. Every text hash counts as static (a page the static text set already knows). */
  look(): Snapshot {
    const body = this.dom.window.document.body as unknown as DomLike;
    const url = BASE + this.path;
    const all = new Set(snapshot(fromDom(body), { url }).snapshot.text_hashes);
    const r = snapshot(fromDom(body), { url, staticSet: () => all });
    this.snap = r.snapshot;
    this.refs = r.refs;
    return this.snap;
  }

  /** Submits `form` as the browser would (multipart with the code-set files), optionally pressed by `by`. */
  async submit(form: HTMLFormElement, by?: El, extra: Record<string, string> = {}): Promise<void> {
    const w = this.dom.window;
    const fd = new FormData();
    for (const el of Array.from(form.elements) as El[]) {
      const name = el.getAttribute("name");
      if (!name || el instanceof w.HTMLButtonElement) continue;
      if (el instanceof w.HTMLInputElement) {
        if ((el.type === "checkbox" || el.type === "radio") && !el.checked) continue;
        if (el.type === "file") { const f = this.files.get(name); if (f) fd.append(name, f); continue; }
      }
      fd.append(name, (el as HTMLInputElement).value);
    }
    if (by instanceof w.HTMLButtonElement && by.name) fd.set(by.name, by.value);
    for (const [k, v] of Object.entries(extra)) fd.set(k, v);
    const action = new URL(form.getAttribute("action") ?? this.path, BASE + this.path).pathname;
    if ((form.getAttribute("method") ?? "get").toLowerCase() === "get") await this.go(action);
    else await this.go(action, { method: "POST", body: fd });
  }
}

/** Synthetic upload: only the magic bytes the simulator's type check reads, plus filler. */
const sample = (photo: boolean) => photo
  ? new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "synthetic"], "sample.jpg")
  : new File(["%PDF-1.4\n% synthetic\n"], "sample.pdf");

/** Swap-in as the server does it (apps/web swapin.ts): bind in the fieldmap, a value on file, validator passes. */
function swapIn(client: CanaryClient, bind: string | undefined): string {
  const entry = bind && fieldmap[bind];
  const v = bind && client[bind.replace(/^client\./, "") as keyof CanaryClient];
  if (!entry || !v) throw new Error("missing_data");
  if (entry.validator && !FIELD_VALIDATORS[entry.validator].safeParse(v).success) throw new Error("missing_data");
  return v;
}

/** The executor (apps/extension page/execute.ts) on jsdom: one act on the element of the current snapshot. */
async function execute(s: Session, client: CanaryClient, act: Act): Promise<Snapshot> {
  const el = act.target_id === undefined ? undefined : (s.refs[act.target_id] as unknown as El | undefined);
  if (!el) throw new Error("stale_target");
  if (scanGates(s.snap).controls.has(act.target_id!)) throw new Error("gate"); // R1: never on a gate control
  switch (act.op) {
    case zActOp.enum.TYPE:
      if (!(el instanceof s.dom.window.HTMLInputElement)) throw new Error("no_match");
      el.value = swapIn(client, act.bind);
      return s.look();
    case zActOp.enum.SELECT: {
      if (!(el instanceof s.dom.window.HTMLSelectElement)) throw new Error("no_match");
      const want = swapIn(client, act.bind);
      const opt = Array.from(el.options).find((o) => o.value === want || o.text.trim() === want);
      if (!opt) throw new Error("no_match");
      el.value = opt.value;
      return s.look();
    }
    case zActOp.enum.UPLOAD: {
      if (!(el instanceof s.dom.window.HTMLInputElement) || el.type !== "file") throw new Error("no_match");
      s.files.set(el.name, sample(/photo/.test(el.name)));
      // The snapshot reads `files.length`; jsdom cannot set a FileList, so mark the input as holding one.
      Object.defineProperty(el, "files", { value: { length: 1 }, configurable: true });
      return s.look();
    }
    case zActOp.enum.CLICK:
      if (el instanceof s.dom.window.HTMLInputElement && (el.type === "radio" || el.type === "checkbox")) {
        el.checked = el.type === "radio" ? true : !el.checked;
        return s.look();
      }
      if (el instanceof s.dom.window.HTMLAnchorElement) { await s.go(el.getAttribute("href")!); return s.snap; }
      if (el instanceof s.dom.window.HTMLButtonElement && el.form) { await s.submit(el.form, el); return s.snap; }
      throw new Error("no_match");
  }
  throw new Error("invalid_act");
}

/** The scripted human at a gate page: only gate inputs (and the declaration), then the page's button (R1). */
async function human(s: Session, dsc: boolean, trn: string): Promise<void> {
  const doc = s.dom.window.document;
  const gate: Record<string, Record<string, string>> = {
    "/login": { username: SIM.username, password: SIM.password, captcha: SIM.captcha },
    "/login/otp": { otp: SIM.otp },
    "/registration/partA": { captcha: SIM.captcha },
    "/registration/partA/otp": { mobile_otp: SIM.otp, email_otp: SIM.otp },
    "/registration/trn": { trn, captcha: SIM.captcha },
    "/registration/trn/otp": { otp: SIM.otp },
    "/registration/submit": { declaration: "on" },
    "/registration/submit/dsc": { certificate: "SIMULATED TEST CERTIFICATE (Class 3)" },
    "/registration/submit/evc": { evc: SIM.otp },
    "/registration/aadhaar": { aadhaar_otp: SIM.otp },
    "/registration/gsk": { gsk_centre: "GSK 1 - Synthetic Centre North", gsk_slot: "Morning (10:00 to 13:00)" },
  };
  const values = gate[s.path];
  const form = doc.querySelector("form");
  if (!values || !form) throw new Error(`no gate page at ${s.path}`);
  const buttons = Array.from(form.querySelectorAll("button"));
  const by = s.path === "/registration/submit" ? buttons.find((b) => b.value === (dsc ? "DSC" : "EVC")) : buttons[0];
  await s.submit(form, by, values);
}

interface Result { ref: string; ok: boolean; steps: number; code: number; humanGates: number; passed: number; match: Record<string, number>; fail?: string }

async function run(client: CanaryClient): Promise<Result> {
  const steps = activeSteps(recipe, (bind) => client[bind.replace(/^client\./, "") as keyof CanaryClient]);
  const dsc = steps.some((x) => x.id === "submit.dsc");
  const r: Result = { ref: client.ref, ok: false, steps: steps.length, code: 0, humanGates: 0, passed: 0, match: {} };
  const cache = new Map<string, Fingerprint>();
  const store: CacheStore = {
    lookup: async (p, k) => cache.get(`${p}|${k}`),
    ok: async (p, k, fp) => void cache.set(`${p}|${k}`, fp),
    fail: async (p, k) => void cache.delete(`${p}|${k}`),
  };
  const s = new Session();
  await s.go("/sim/reset");
  await s.go("/login");
  let trn = "";
  for (let i = 0; i < steps.length; i++) {
    const step: RecipeStep = steps[i]!;
    if (s.path === "/registration/partA/trn") trn = s.dom.window.document.querySelector("strong")?.textContent?.trim() ?? trn;
    if (s.snap.page_sig !== step.page) {
      // A gate step on a page the human already left with the gate before it (login + captcha on one page).
      if ((step.gate ?? gateAt.get(step.id)) && steps.slice(i + 1).some((x) => x.page === s.snap.page_sig)) { r.passed++; continue; }
      r.fail = `${step.id}: page ${s.snap.page_sig} (${s.path}) is not ${step.page}`;
      return r;
    }
    if (step.gate ?? gateAt.get(step.id)) {
      await human(s, dsc, trn);
      r.humanGates++;
      continue;
    }
    if (step.op === zActOp.enum.WAIT) {
      // A WAIT step only observes (the run loop ticks it when its expect is on the page).
      if (!checkExpect(step, s.snap, undefined).ok) { r.fail = `${step.id}: expect not met on ${s.path}`; return r; }
      continue;
    }
    const out = await resolve(step, s.snap, {
      cache: store, binds: new Set(Object.keys(fieldmap)),
      execute: (act) => execute(s, client, act),
      aiResolve: async () => { throw new Error("no AI in this check"); },
      sessionTags: async () => ({ names: new Map() }), // no AI turn here, so no table to mask
    });
    if (!out.ok) {
      r.fail = `${step.id}: ${out.failure} (${out.method}) ${out.detail.replace(/"[^"]*"/g, '"…"').slice(0, 100)}`;
      return r;
    }
    r.code++;
    r.match[out.match] = (r.match[out.match] ?? 0) + 1;
  }
  r.ok = s.path === "/registration/ack" && /Application Reference Number/.test(s.dom.window.document.body.textContent ?? "");
  if (!r.ok) r.fail = `ended on ${s.path}`;
  return r;
}

const refs = process.argv.slice(2).filter((a) => a !== "--");
const clients = refs.length ? refs.map((ref) => simClient(ref) ?? (() => { throw new Error(`unknown client ${ref}`); })()) : SIM_CLIENTS;
let failed = 0;
for (const c of clients) {
  const r = await run(c);
  if (!r.ok) failed++;
  console.log(`${r.ok ? "PASS" : "FAIL"} ${r.ref.padEnd(9)} ${c.constitution.padEnd(30)} promoters ${c.promoter_count}  active steps ${r.steps}, code acts ${r.code}, human gates ${r.humanGates} (+${r.passed} passed with the gate before), matched ${Object.entries(r.match).map(([k, n]) => `${k} ${n}`).join(" / ")}${r.fail ? `  -> ${r.fail}` : ""}`);
}
console.log(failed ? `${failed} of ${clients.length} clients failed` : `all ${clients.length} clients reached the acknowledgement; the human did gates only`);
process.exitCode = failed ? 1 : 0;
