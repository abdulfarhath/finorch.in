/**
 * Part A (send-word) fail-without-fix proofs. For each row of scenarios/send-word.bench.ts (and the unit rows of the snapshot /
 * extension packages): apply ONE small string break to the product code (the fix it guards), run that row alone, require it to
 * FAIL (and record the assertion), restore the file from memory (finally block, SIGINT / SIGTERM / exit).
 *
 *   cd apps/web && npx tsx src/bench/proofs/send-word-proofs.ts [--only <row substring>] [--md <out.md>] [--check]
 *
 * No model is called (the bench model is scripted). Exit 1 if a break does not make its row fail, or does not match exactly once.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const ROOT = resolve(WEB, "../..");
interface Patch { file: string; find: string; replace: string }
interface Proof { row: string; break: string; patches: Patch[]; /** a unit test file (relative to the repo root) instead of the bench file */ unit?: string }
const P = (file: string, find: string, replace: string): Patch => ({ file, find, replace });

const BENCH = "apps/web/src/bench/scenarios/send-word.bench.ts";
const TRAINING = "apps/web/src/lib/engine/training.ts", HANDLE = "apps/web/src/lib/controller/handle.ts", GATES = "packages/snapshot/src/gates.ts", HANDS = "apps/extension/src/hands.ts", PICK = "apps/web/src/lib/engine/send-pick.ts"; void PICK;

const NO_ATTACH = P(TRAINING, 'if (kind === "SUBMIT" && !o.target && snap && scan) {', 'if (false && kind === "SUBMIT" && !o.target && snap && scan) {');
const NO_FINDER = P(GATES, "if (after.length === 1) return after[0];", "return undefined;");
const NO_STRUCT = P(GATES, 'if (e.role === "button" && sendArrow(e) && !controls.has(e.id)) controls.set(e.id, K.SUBMIT);', "void sendArrow;");
const NO_PAY_A = P(GATES, "  if (kind && kind !== K.SUBMIT) return false;\n", "");
const CLICKCHECK = "apps/extension/src/page/click-check.ts";
const NO_LIVE = P(CLICKCHECK, 'kind === undefined || kind === "SUBMIT"', "true");
const NO_EXT = P(HANDS, "(scan.controls.get(el.id) !== \"SUBMIT\" && !sendControlOk(snap, el, scan))", "false");
const NO_PAY_B = P(GATES, "  if (word && word !== K.SUBMIT) return false;", "");

export const PROOFS: Proof[] = [
  { row: "send-word:gate-answer-attaches-the-send-control", break: "a GATE SUBMIT gets no control attached", patches: [NO_ATTACH] },
  { row: "send-word:gate-answer-attaches-the-send-control", break: "findSendControl finds nothing", patches: [NO_FINDER] },
  { row: "send-word:icon-arrow-named-free-mode-presses-send", break: "a GATE SUBMIT gets no control attached", patches: [NO_ATTACH] },
  { row: "send-word:icon-arrow-named-free-mode-presses-send", break: "findSendControl finds nothing", patches: [NO_FINDER] },
  { row: "send-word:icon-arrow-unnamed-free-mode-presses-send", break: "an unnamed arrow after a filled box is not classified SUBMIT", patches: [NO_STRUCT] },
  { row: "send-word:icon-arrow-unnamed-free-mode-presses-send", break: "a GATE SUBMIT gets no control attached", patches: [NO_ATTACH] },
  { row: "send-word:icon-arrow-free-mode-off-attaches-it-and-waits", break: "an unnamed arrow after a filled box is not classified SUBMIT", patches: [NO_STRUCT] },
  { row: "send-word:icon-arrow-free-mode-off-attaches-it-and-waits", break: "a GATE SUBMIT gets no control attached", patches: [NO_ATTACH] },
  { row: "send-word:no-control-shows-press-it-in-the-tab-never-a-yes", break: "a SUBMIT gate with no control shows the plain card", patches: [P(TRAINING, "...(noButton ? [SEND_TERMS.pressInTab] : []),", "...([] as string[]),")] },
  { row: "send-word:send-it-after-a-gate-with-no-control-presses-it", break: "the owner's words never reach the picker", patches: [P(HANDLE, "deps.sendWord && decide(view, intent).kind", "false && deps.sendWord && decide(view, intent).kind")] },
  { row: "send-word:send-it-after-a-gate-with-no-control-presses-it", break: "the picked control is not attached to the gate", patches: [P(TRAINING, "    t.gate.target = target;\n    return true;", "    return false;")] },
  { row: "send-word:send-it-after-a-gate-with-no-control-presses-it", break: "the extension refuses a control the owner's words named", patches: [P(HANDS, "&& !sendControlOk(snap, el, scan)", "&& true")] },
  { row: "send-word:a-control-far-from-the-box-is-never-pressed-free", break: "no distance check, the extension takes any control", patches: [P(GATES, "Math.abs(k - i) <= SEND_NEAR", "true"), NO_EXT] },
  { row: "send-word:a-control-far-from-the-box-is-never-pressed-asks", break: "no distance check, the extension takes any control", patches: [P(GATES, "Math.abs(k - i) <= SEND_NEAR", "true"), NO_EXT] },
  { row: "send-word:free-mode-with-no-control-picks-from-the-order", break: "free mode never asks the picker at the gate", patches: [P(TRAINING, "(free ? await db(l, (t) => pickSendControl(", "(false ? await db(l, (t) => pickSendControl(")] },
  { row: "send-word:payment-is-never-pressed-even-if-the-model-names-it", break: "code, extension and the live element check let a payment control pass", patches: [NO_PAY_A, NO_PAY_B, NO_EXT, NO_LIVE] },
  { row: "send-word:gov-submit-still-asks", break: "the stop list ignores the government host", patches: [P(TRAINING, 'const free = kind === "SUBMIT" && (await submitAuto(l));', 'const free = kind === "SUBMIT";')] },
  { row: "send-word: on an OTP / captcha / payment page an unnamed arrow", break: "structural rule ignores the page's own gate", unit: "packages/snapshot/src/gates.test.ts", patches: [P(GATES, "if (found.size > 0 || declaration || controls.has(box.id)) return;", "if (false) return;")] },
  { row: "send-word: a control the scan marks PAYMENT is refused by its kind", break: "scan kind not checked in sendControlOk", unit: "packages/snapshot/src/gates.test.ts", patches: [NO_PAY_A, P(GATES, "  if (scan.gates.some((g) => g.kind !== K.SUBMIT)) return false; // another gate owns this page\n", ""), NO_PAY_B] },
  // Unit rows (snapshot / extension packages).
  { row: "send-word: findSendControl prefers a gate-opening Submit", break: "the gate's own order is ignored (snapshot order)", unit: "packages/snapshot/src/gates.test.ts", patches: [P(GATES, "const first = (scan.gates.find((g) => g.kind === K.SUBMIT)?.elementIds ?? []).map((id) => snapshot.els[id]).find((e): e is SnapEl => !!e && all.includes(e));", "const first = all[0] && (scan.gates.find((g) => g.kind === K.SUBMIT)?.elementIds ?? []).length ? all[0] : undefined;")] },
  { row: "send-word: a nameless button right after a filled message box is the box's Send", break: "no structural rule", unit: "packages/snapshot/src/gates.test.ts", patches: [NO_STRUCT] },
  { row: "send-word: sendControlOk takes a near unnamed arrow", break: "distance not checked", unit: "packages/snapshot/src/gates.test.ts", patches: [P(GATES, "Math.abs(k - i) <= SEND_NEAR", "true")] },
  { row: "send-word: sendControlOk takes a near unnamed arrow", break: "another gate kind passes (scan)", unit: "packages/snapshot/src/gates.test.ts", patches: [NO_PAY_A, NO_PAY_B] },
  { row: "send-word: findSendControl prefers a gate-opening Submit", break: "the gate-opening Submit is not preferred", unit: "packages/snapshot/src/gates.test.ts", patches: [P(GATES, "  if (first) return first;", "")] },
  { row: "send-word: on a gate page every button is SUBMIT", break: "a list row can be the Send (finder and check)", unit: "packages/snapshot/src/gates.test.ts", patches: [P(GATES, "&& !e.secret && !e.row && !e.search && (!!e.label", "&& !e.secret && (!!e.label"), P(GATES, "|| el.secret || el.row || el.search) return false;", "|| el.secret || el.search) return false;")] },
  { row: "send-word: an arrow the owner's words named is clicked only next to a filled box", break: "extension takes any SUBMIT-less control", unit: "apps/extension/src/hands.test.ts", patches: [P(HANDS, "&& !sendControlOk(snap, el, scan)", "&& false")] },
];

const original = new Map<string, string>();
const abs = (f: string) => resolve(ROOT, f);
function restore(): void { for (const [f, s] of original) writeFileSync(abs(f), s); original.clear(); }
process.on("exit", restore);
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { restore(); process.exit(130); });

function apply(ps: Patch[]): void {
  for (const p of ps) {
    const cur = readFileSync(abs(p.file), "utf8");
    if (!original.has(p.file)) original.set(p.file, cur);
    const at = cur.indexOf(p.find);
    if (at < 0 || cur.indexOf(p.find, at + 1) >= 0) throw new Error(`break does not match exactly once in ${p.file}: ${p.find.slice(0, 70)}`);
    writeFileSync(abs(p.file), cur.replace(p.find, () => p.replace));
  }
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function runRow(p: Proof): { ok: boolean; why: string } | undefined {
  const file = p.unit ?? BENCH;
  const args = ["tsx", "--test", "--test-concurrency=1", `--test-name-pattern=${p.unit ? esc(p.row) : `^${esc(p.row)}$`}`, file.replace(/^apps\/web\//, "")];
  const cwd = p.unit ? resolve(ROOT, p.unit.split("/").slice(0, 2).join("/")) : WEB;
  const r = spawnSync("npx", p.unit ? ["tsx", "--test", `--test-name-pattern=${esc(p.row)}`, p.unit.split("/").slice(2).join("/")] : args, { cwd, encoding: "utf8", env: { ...process.env, ...(p.unit ? {} : { TSX_TSCONFIG_PATH: resolve(WEB, "tsconfig.json") }) }, maxBuffer: 1 << 28 });
  const lines = `${r.stdout}\n${r.stderr}`.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = /^(not ok|ok) \d+ - (.+)$/.exec(lines[i]!);
    if (!m || !(p.unit ? m[2]!.startsWith(p.row) : m[2] === p.row)) continue;
    let why = "";
    if (m[1] === "not ok") {
      for (let j = i + 1; j < Math.min(i + 40, lines.length) && !/^(not ok|ok) \d+ - /.test(lines[j]!); j++) {
        const e = /^\s*error: (.*)$/.exec(lines[j]!);
        if (e) { let t = e[1]!; if (/^[|>][-+]?$/.test(t)) t = (lines.slice(j + 1, j + 6).find((x) => x.trim() !== "") ?? "").trim(); why = t.replace(/^['"]|['"]$/g, "").slice(0, 160); break; }
      }
    }
    return { ok: m[1] === "ok", why };
  }
  return undefined;
}

const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : undefined;
const mdOut = process.argv.includes("--md") ? process.argv[process.argv.indexOf("--md") + 1] : undefined;
const stale = PROOFS.flatMap((p) => p.patches.filter((x) => { const c = readFileSync(abs(x.file), "utf8"); const i = c.indexOf(x.find); return i < 0 || c.indexOf(x.find, i + 1) >= 0; }).map((x) => `${p.row}: ${x.file}: ${x.find.slice(0, 80)}`));
if (stale.length) { console.log(`STALE break(s):\n${stale.join("\n")}`); process.exit(1); }
if (process.argv.includes("--check")) { console.log(`all ${PROOFS.length} breaks match`); process.exit(0); }

const md = ["| Row | Break applied | Result | Failing assertion |", "|---|---|---|---|"];
let bad = 0;
for (const p of PROOFS.filter((x) => !only || x.row.includes(only))) {
  let res: { ok: boolean; why: string } | undefined;
  try { apply(p.patches); res = runRow(p); } finally { restore(); }
  const failed = res !== undefined && !res.ok;
  if (!failed) bad++;
  console.log(`${failed ? "ok  " : "BAD "} ${p.row} | ${p.break} | ${res?.why ?? (res ? "row passed" : "row not found")}`);
  md.push(`| ${p.row} | ${p.break} | ${failed ? "FAIL as expected" : res ? "NOT CAUGHT (row passed)" : "ROW NOT FOUND"} | ${(res?.why ?? "").replace(/\|/g, "\\|")} |`);
}
if (mdOut) writeFileSync(resolve(mdOut), md.join("\n") + "\n");
console.log(bad ? `${bad} problem(s)` : "all proofs hold");
process.exit(bad ? 1 : 0);
