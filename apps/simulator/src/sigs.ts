// Page signatures of the simulator pages, computed with the real @orchesh/snapshot code on a jsdom DOM,
// checked against the REG-01 seed skill (packages/db/seed/reg01). Run with the simulator up: `pnpm sim`,
// then `pnpm --filter @orchesh/simulator run sigs`. Exit code 1 = the seed does not match the pages.
// Uses canary values only (B7). A wrong `page` in the seed stops watch mode ticking that page (A-52).
// shortcut: no computed-style hidden check (the extension passes one); the simulator CSS hides nothing — upgrade: run the extension's isHidden in a real browser
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { EXTRA_FIELD_KEYS, parseWhen, zFieldmap, zGates, zRecipe } from "@orchesh/shared";
import { checkExpect, ruleMatch } from "@orchesh/resolver";
import { fromDom, snapshot, type DomLike, type Snapshot } from "@orchesh/snapshot";
import { simClient } from "./clients.ts";
import { PART_A, SIM, TABS, promoterRow, type Field } from "./pages.ts";

const BASE = `http://localhost:${process.env.SIM_PORT ?? 4000}`;
// canary3 (a partnership) has 3 promoter rows, so every promoter page state is walked with valid values.
const client = simClient("canary3")!;
let cookie = "";

/** One request, redirects not followed. Returns the redirect target or the page HTML. */
async function hit(path: string, body?: URLSearchParams | FormData): Promise<{ go?: string; html: string }> {
  const res = await fetch(BASE + path, { method: body ? "POST" : "GET", body, redirect: "manual", headers: { cookie } });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0]!;
  return { go: res.headers.get("location") ?? undefined, html: await res.text() };
}

interface Page { path: string; sig: string; snap: Snapshot; bare: Snapshot; states: { snap: Snapshot; bare: Snapshot }[] }
const pages: Page[] = [];
const problems: string[] = [];

/**
 * Snapshots one page state. `snap` is taken again with every text hash as static, so links and text show their labels.
 * `key` names the page state group when one URL has two signatures (promoters with and without saved rows).
 */
function see(path: string, html: string, state = "", key = path): string {
  const body = new JSDOM(html).window.document.body as unknown as DomLike;
  const url = BASE + path;
  const bare = snapshot(fromDom(body), { url }).snapshot;
  const all = new Set(bare.text_hashes);
  const snap = snapshot(fromDom(body), { url, staticSet: () => all }).snapshot;
  const first = pages.find((p) => p.path === key);
  if (!first) pages.push({ path: key, sig: snap.page_sig, snap, bare, states: [{ snap, bare }] });
  else if (first.sig !== snap.page_sig) problems.push(`${key}: signature changes with page state (${state}): ${first.sig} -> ${snap.page_sig}`);
  else first.states.push({ snap, bare });
  return snap.page_sig;
}

async function get(path: string, state?: string): Promise<string> {
  const r = await hit(path);
  if (r.go) throw new Error(`GET ${path} redirects to ${r.go}`);
  see(path, r.html, state);
  return r.html;
}

/** Posts a form that must be accepted; returns the redirect target. */
async function post(path: string, body: URLSearchParams | FormData): Promise<string> {
  const r = await hit(path, body);
  if (!r.go) throw new Error(`POST ${path} was not accepted`); // no page text: it echoes posted values
  return r.go;
}

const form = (o: Record<string, string>) => new URLSearchParams(o);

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

// ---------- walk every page ----------

await hit("/sim/reset");
await get("/");
await get("/login");
see("/login", (await hit("/login", form({}))).html, "field errors");
await post("/login", form({ username: SIM.username, password: SIM.password, captcha: SIM.captcha }));
await get("/login/otp");
await post("/login/otp", form({ otp: SIM.otp }));
await get("/dashboard");

await get("/registration/partA");
see("/registration/partA", (await hit("/registration/partA", form({}))).html, "field errors");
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
  see(path, (await hit(path, form({ action: "save" }))).html, "field errors");
  if (t.id === "promoters") {
    // Entry form + list of saved rows (the portal's shape): no saved row = one signature, 1..n saved rows = another.
    const saved = `${path} (saved rows)`;
    await post(path, fill(promoterRow(1), { action: "add" }));
    const one = see(path, (await hit(path)).html, "1 saved row", saved);
    if (one === pages.find((p) => p.path === path)!.sig) problems.push(`${path}: saved rows keep the no-row signature (README says they differ)`);
    see(path, (await hit(path, form({ action: "add" }))).html, "row 2 field errors", saved);
    await post(path, fill(promoterRow(2), { action: "add" }));
    see(path, (await hit(path)).html, "2 saved rows", saved);
    await post(path, form({ action: "edit_1" }));
    see(path, (await hit(path)).html, "editing row 1", saved);
    await post(path, fill(promoterRow(1), { action: "add" })); // row 1 saved again; the form opens a new row 3
    await post(path, fill(promoterRow(3), { action: "save" }));
    continue;
  }
  await post(path, fill(t.fields, { action: "save" }));
}
for (const t of TABS) {
  const path = `/registration/partB/${t.id}`;
  if (t.id === "promoters") see(path, (await hit(path)).html, "saved and filled", `${path} (saved rows)`);
  else await get(path, "saved and filled");
}

await get("/registration/review");
await get("/registration/submit");
see("/registration/submit", (await hit("/registration/submit", form({ via: "EVC" }))).html, "declaration not ticked");
await post("/registration/submit", form({ declaration: "on", via: "EVC" }));
await get("/registration/submit/dsc");
await get("/registration/submit/evc");
await post("/registration/submit/evc", form({ evc: SIM.otp }));
await get("/registration/aadhaar");
await post("/registration/aadhaar", form({ aadhaar_otp: SIM.otp }));
await get("/registration/gsk");
see("/registration/gsk", (await hit("/registration/gsk", form({}))).html, "field errors");
await post("/registration/gsk", form({ gsk_centre: "GSK 1 - Synthetic Centre North", gsk_slot: "Morning (10:00 to 13:00)" }));
await get("/registration/ack");

for (const p of pages) console.log(`${p.sig}  ${p.path}`);

// ---------- check the seed skill ----------

const seed = (f: string): unknown => JSON.parse(readFileSync(new URL(`../../../packages/db/seed/reg01/${f}`, import.meta.url), "utf8"));
const recipe = zRecipe.parse(seed("recipe.json"));
const gates = zGates.parse(seed("gates.json"));
const fieldmap = zFieldmap.parse(seed("fieldmap.json"));
const bySig = new Map(pages.map((p) => [p.sig, p]));
const notes: string[] = [];

for (const s of recipe.steps) {
  const p = bySig.get(s.page);
  if (!p) { problems.push(`step ${s.id}: page ${s.page} is no simulator page`); continue; }
  const next = s.expect?.next_page;
  if (next !== undefined && !bySig.has(next)) problems.push(`step ${s.id}: expect.next_page ${next} is no simulator page`);
  if (s.target) {
    const m = ruleMatch(s, p.snap);
    if (!m.el) problems.push(`step ${s.id}: target ${s.target.role} "${s.target.label.join('" | "')}" on ${p.path}: ${m.failure}`);
    else if (m.match !== "exact") notes.push(`step ${s.id}: target matches "${m.el.label ?? ""}" by ${m.match} only`);
    else if (!ruleMatch(s, p.bare).el) notes.push(`step ${s.id}: ${s.target.role} target on ${p.path} gets its label only from the static text set (V2/V7)`);
  }
  if (s.expect?.visible_label !== undefined) {
    // The label is checked where the step leads (Add New: the next promoter row's heading), in any state of that page.
    const at = (next !== undefined && bySig.get(next)) || p;
    const shown = (x: Snapshot) => checkExpect({ ...s, expect: { visible_label: s.expect!.visible_label } }, x, undefined).ok;
    const state = at.states.find((x) => shown(x.snap));
    if (!state) problems.push(`step ${s.id}: "${s.expect.visible_label}" not visible on ${at.path}`);
    else if (!shown(state.bare)) notes.push(`step ${s.id}: expect.visible_label on ${at.path} is seen only through the static text set (V2/V7)`);
  }
}
for (const g of gates) {
  const step = recipe.steps.find((s) => s.id === g.where.step_id);
  if (step?.page !== g.where.page) problems.push(`gate ${g.kind} at ${g.where.step_id}: page ${g.where.page} is not the step's page`);
}
for (const [bind, f] of Object.entries(fieldmap)) {
  if (!pages.some((p) => p.snap.els.some((e) => e.role === f.role && e.label === f.label)))
    problems.push(`fieldmap ${bind}: no ${f.role} "${f.label}" on any page`);
}
// Every bind (fieldmap and `when`) is a client profile key (business keys + packages/shared client-fields.ts).
const keys = new Set<string>([...Object.keys(client), ...EXTRA_FIELD_KEYS]);
for (const bind of [...Object.keys(fieldmap), ...(recipe.branches ?? []).flatMap((b) => parseWhen(b.when).map((c) => c.bind))])
  if (!keys.has(bind.replace(/^client\./, ""))) problems.push(`bind ${bind}: no client profile key`);

for (const n of notes) console.log(`note: ${n}`);
for (const x of problems) console.error(`MISMATCH: ${x}`);
console.log(problems.length ? `${problems.length} mismatches` : `seed matches: ${recipe.steps.length} steps, ${gates.length} gates, ${pages.length} page states`);
process.exitCode = problems.length ? 1 : 0;
