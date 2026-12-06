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
import { BASE, walkPages } from "./walk.ts";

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

await walkPages(see, (m) => problems.push(m));

for (const p of pages) console.log(`${p.sig}  ${p.path}`);

// ---------- check the seed skill ----------

const seed = (f: string): unknown => JSON.parse(readFileSync(new URL(`../../../packages/db/seed/reg01/${f}`, import.meta.url), "utf8"));
const recipe = zRecipe.parse(seed("recipe.json"));
const gates = zGates.parse(seed("gates.json"));
const fieldmap = zFieldmap.parse(seed("fieldmap.json"));
// canary3: the client the walk fills in (walk.ts); its keys are the profile keys.
const client = simClient("canary3")!;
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
