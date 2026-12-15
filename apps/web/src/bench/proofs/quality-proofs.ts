/**
 * Q7 fail-without-fix proofs. For each row of scenarios/quality.bench.ts: apply ONE small string break to the product code
 * (the fix it guards), run that row alone, require it to FAIL (and record the assertion), restore the file. Then the
 * QUALITY_PROOF=off table: every feature row must fail with the switch off, every invariant row must still pass.
 *
 *   cd apps/web && npx tsx src/bench/proofs/quality-proofs.ts [--only <row substring>] [--md <out.md>]
 *
 * Files are restored from memory in a finally block and on SIGINT / SIGTERM / exit; the tree is checked clean at the end
 * (`git diff --quiet` over the touched files). No model is called (the bench model is scripted). Exit 1 if any break
 * does not make its row fail, or an invariant row fails under QUALITY_PROOF=off.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const BENCH = "src/bench/scenarios/quality.bench.ts", VISION_BENCH = "src/bench/scenarios/quality-vision.bench.ts";
interface Patch { file: string; find: string; replace: string }
interface Proof { row: string; break: string; patches: Patch[]; /** the bench file of the row (default quality.bench.ts) */ bench?: string }

const P = (file: string, find: string, replace: string): Patch => ({ file, find, replace });
const MODELS = "src/lib/ai/models.ts", QUALITY = "src/lib/engine/quality.ts", TRAINING = "src/lib/engine/training.ts", LOOP = "src/lib/engine/loop.ts", GOV = "src/lib/gov.ts", CONTEXT = "src/lib/brain/context.ts", LOAD = "src/lib/brain/load.ts", SCORECARD = "src/bench/harness/scorecard.ts";
const EXPLORER = "src/lib/engine/explorer.ts", SHOT = "src/lib/ai/shot.ts", POLICY = "src/lib/policy.ts", REPLAY = "src/lib/engine/replay-v4.ts";
const CALL = "../../packages/ai-proxy/src/call.ts", VISION = "../extension/src/page/vision.ts";

export const PROOFS: Proof[] = [
  { row: "models-map-all-opus-by-default", break: "accurate tier answers Sonnet for page reading", patches: [P(MODELS, 'if (modelTier() === "accurate") return "opus";', 'if (modelTier() === "accurate") return "sonnet";')] },
  { row: "models-map-all-opus-by-default", break: "low effort allowed in the accurate tier", patches: [P(MODELS, 'modelTier() === "fast";', "true;")] },
  { row: "replay-confirms-are-opus-by-default", break: "confirm role on Sonnet in the accurate tier", patches: [P(MODELS, 'check: "opus", confirm: "opus"', 'check: "opus", confirm: "sonnet"')] },
  { row: "models-map-fast-tier-sonnet-for-pages", break: "check role mapped to Sonnet", patches: [P(MODELS, 'check: "opus", confirm', 'check: "sonnet", confirm')] },
  { row: "models-map-fast-tier-sonnet-for-pages", break: "page-reading switch (QUALITY_PAGE_MODEL) ignored", patches: [P(MODELS, "return e === \"opus\" || e === \"sonnet\" ? e : PAGE_READING;", "return PAGE_READING;")] },
  { row: "models-map-fast-tier-sonnet-for-pages", break: "brain role mapped to Sonnet", patches: [P(MODELS, 'plan: "opus", brain: "opus"', 'plan: "opus", brain: "sonnet"')] },
  { row: "quality-off-restores-old-behaviour", break: "qualityFirst() always true", patches: [P(POLICY, "(): boolean => qualityOverride ??", "(): boolean => (qualityOverride, true) ??")] },
  { row: "quality-off-restores-old-behaviour", break: "model map ignores the switch", patches: [P(MODELS, "  if (!qualityFirst()) return undefined;\n", "")] },
  { row: "plan-shown-and-updated", break: "qualityPlan makes no call", patches: [P(QUALITY, "if (!model) return null; // quality is off", "return null;")] },
  { row: "plan-shown-and-updated", break: "plan on Sonnet", patches: [P(MODELS, 'heal: "opus", plan: "opus", brain: "opus"', 'heal: "opus", plan: "sonnet", brain: "opus"')] },
  { row: "check-blocks-done-when-message-missing", break: "final check never refuses Done", patches: [P(TRAINING, 'if (fin.happened !== "yes") {', "if (false) {")] },
  { row: "full-snapshot-no-cut-in-quality", break: "quality table budget cut to 6000 chars", patches: [P(EXPLORER, "QUALITY_TABLE_CHARS = 480_000;", "QUALITY_TABLE_CHARS = 6_000;")] },
  { row: "replay-confirms-before-act", break: "no confirm before a replay act", patches: [P(LOOP, "if (qualityFirst() && isAction(step) && !gateOf(st, step)", "if (false && isAction(step) && !gateOf(st, step)")] },
  { row: "replay-confirms-before-act", break: "a doubt gets no Opus look (second ask uses the Sonnet role)", patches: [P(LOOP, 'snap, shot, epoch, role: "look" }', 'snap, shot, epoch, role: "confirm" }')] },
  { row: "replay-wrong-page-is-not-acted-on", break: "a confirmed-wrong page still goes on", patches: [P(LOOP, 'if (c.right_page !== "no" && c.right_target !== "no") return "go"; // unsure after the Opus look: the resolver decides', 'return "go";')] },
  { row: "replay-wrong-page-is-not-acted-on", break: "confirm skipped", patches: [P(LOOP, "if (qualityFirst() && isAction(step) && !gateOf(st, step)", "if (false && isAction(step) && !gateOf(st, step)")] },
  { row: "repair-gets-3-tries-then-asks", break: "repair gets 1 look", patches: [P(REPLAY, "QUALITY_HEAL_TURNS = 3;", "QUALITY_HEAL_TURNS = 1;")] },
  { row: "repair-gets-3-tries-then-asks", break: "repair looks on the page model (Sonnet), not heal (Opus)", patches: [P(EXPLORER, 'modelFor(input.role ?? "page")', 'modelFor("page")')] },
  { row: "screenshot-fields-masked-black", break: "no screenshot is ever asked for", patches: [P(TRAINING, "if (!qualityFirst() || l.shot || (l.shotTries ?? 0) >= 2 || isGatePage(snap)) return false;", "return false;")] },
  { row: "screenshot-fields-masked-black", break: "call() drops the image blocks", patches: [P(CALL, "[...user, ...imageBlocks]", "user")] },
  { row: "unmasked-screenshot-never-sent:unmasked", break: "acceptShot skips the black-pixel check", patches: [P(SHOT, "if (!v.ok ||", "if (false ||")] },
  { row: "unmasked-screenshot-never-sent:unmasked", break: "acceptShot returns ok at once (any image passes)", patches: [P(SHOT, "  if (isGatePage(snap)) return { ok: false, reason: \"gate_page\" };\n  const p = zShot.safeParse(raw);", "  if (isGatePage(snap)) return { ok: false, reason: \"gate_page\" };\n  const p = zShot.safeParse(raw);\n  if (p.success) return { ok: true, shot: { png: p.data.png, w: p.data.w, h: p.data.h, tokens: 1, boxes: 0, __verified: true } };")] },
  { row: "unmasked-screenshot-never-sent:partial", break: "acceptShot skips the black-pixel check", patches: [P(SHOT, "if (!v.ok ||", "if (false ||")] },
  { row: "unmasked-screenshot-never-sent:echo-skipped", break: "acceptShot skips the echoed-value cover check", patches: [P(SHOT, "if (shotIds(snap, tags).some((id) => !covered.has(id)))", "if (false)")] },
  { row: "unmasked-screenshot-never-sent:no-boxes", break: "acceptShot accepts covered ids with no rectangle", patches: [P(SHOT, "s.masked_ids.length > 0 && s.rects.length === 0", "false")] },
  { row: "unmasked-screenshot-never-sent:field-skipped", break: "acceptShot skips the field-cover check", patches: [P(SHOT, "if (snap.els.some((e) => (FIELD_ROLES.has(e.role) || e.secret) && !covered.has(e.id)))", "if (false)")] },
  { row: "unmasked-screenshot-never-sent:other-page", break: "acceptShot skips the page_sig check", patches: [P(SHOT, "if (s.page_sig !== snap.page_sig ||", "if (false ||")] },
  { row: "unmasked-screenshot-never-sent:bad-png", break: "acceptShot accepts an undecodable PNG", patches: [P(SHOT, "if (!img) return { ok: false, reason: \"unreadable_png\" };", "if (!img) return { ok: true, shot: { png: s.png, w: s.w, h: s.h, tokens: 1, boxes: 0, __verified: true } };")] },
  { row: "unmasked-screenshot-never-sent:size-mismatch", break: "acceptShot skips the size check", patches: [P(SHOT, "if (img.w !== s.w || img.h !== s.h) return { ok: false, reason: \"size_mismatch\" };", "")] },
  { row: "echoed-value-masked", break: "server does not name the echoed elements to cover", patches: [P(TRAINING, "askSnapshot(l, 0, { shot_ids: shotIds(snap, tags),", "askSnapshot(l, 0, { shot_ids: [],")] },
  { row: "echoed-value-masked", break: "acceptShot skips the echoed-value cover check", patches: [P(SHOT, "if (shotIds(snap, tags).some((id) => !covered.has(id)))", "if (false)")] },
  { row: "vision-dynamic-text-is-asked-and-must-be-covered", break: "server names only echoed elements, not dynamic text, to cover", patches: [P(SHOT, "[...new Set([...dynamicIds(snap), ...echoIds(snap, tags)])]", "[...new Set([...echoIds(snap, tags)])]")] },
  { row: "vision-dynamic-text-is-asked-and-must-be-covered", break: "acceptShot checks only echoed elements, not dynamic text", patches: [P(SHOT, "if (shotIds(snap, tags).some((id) => !covered.has(id)))", "if (echoIds(snap, tags).some((id) => !covered.has(id)))")] },
  { row: "step-check-no-keeps-the-page-changing-step", break: "a step check \"no\" takes the acted step out again and asks for another way (old stepCheck)", patches: [P(TRAINING, "if (!tr.steps.some((s) => s.id === job.stepId)) return;", "tr.steps = tr.steps.filter((s) => s.id !== job.stepId); tr.tries += 1; tr.batch = undefined;")] },
  { row: "replay-look-moved-page-is-rechecked", break: "a page that moved under the Q4 look is resolved on at once (no re-check)", patches: [P(LOOP, "if ((st.confirmMoves = (st.confirmMoves ?? 0) + 1) <= 3) return true;", "if ((st.confirmMoves = (st.confirmMoves ?? 0) + 1) <= 0) return true;")] },
  { row: "quality-never-approves-a-gate:pay", break: "quality mode closes a payment / captcha / login gate as soon as it opens", patches: [P(TRAINING, 'const gate = await openGate(t, l.runId, { kind, stepId: cur.training?.gate?.stepId ?? null });', 'const gate = await openGate(t, l.runId, { kind, stepId: cur.training?.gate?.stepId ?? null }); if (qualityFirst() && ["PAYMENT", "CAPTCHA", "LOGIN"].includes(kind)) { await closeGate(t, l.runId); return; }')] },
  { row: "quality-never-approves-a-gate:captcha", break: "quality mode closes a payment / captcha / login gate as soon as it opens", patches: [P(TRAINING, 'const gate = await openGate(t, l.runId, { kind, stepId: cur.training?.gate?.stepId ?? null });', 'const gate = await openGate(t, l.runId, { kind, stepId: cur.training?.gate?.stepId ?? null }); if (qualityFirst() && ["PAYMENT", "CAPTCHA", "LOGIN"].includes(kind)) { await closeGate(t, l.runId); return; }')] },
  { row: "quality-keeps-free-mode-pay-and-gov-rules", break: "quality mode closes a payment / captcha / login gate as soon as it opens", patches: [P(TRAINING, 'const gate = await openGate(t, l.runId, { kind, stepId: cur.training?.gate?.stepId ?? null });', 'const gate = await openGate(t, l.runId, { kind, stepId: cur.training?.gate?.stepId ?? null }); if (qualityFirst() && ["PAYMENT", "CAPTCHA", "LOGIN"].includes(kind)) { await closeGate(t, l.runId); return; }')] },
  { row: "quality-keeps-free-mode-pay-and-gov-rules", break: "quality mode lifts the gov-portal rule", patches: [P(GOV, '  if (!anyGov(hosts)) return wanted; // never affected by the flag', '  if (qualityFirst()) return wanted;\n  if (!anyGov(hosts)) return wanted; // never affected by the flag'), P(GOV, 'import { eq, loadVerifiedSkill, runs, type Tx } from "@orchesh/db";', 'import { eq, loadVerifiedSkill, runs, type Tx } from "@orchesh/db";\nimport { qualityFirst } from "./policy";')] },
  { row: "quality-never-approves-a-gate:send-replay", break: "quality mode clicks an approve gate (Send) by code", patches: [P(LOOP, '  if (covered) await coverClick(st, covered.gateId, covered.free === true, covered.draft === true);\n  // D-stop (login by code)', '  if (covered) await coverClick(st, covered.gateId, covered.free === true, covered.draft === true);\n  else if (approveGate && qualityFirst()) await coverClick(st, approveGate);\n  // D-stop (login by code)')] },
  { row: "quality-never-approves-a-gate:confirm-names-the-gate-button", break: "quality mode clicks an approve gate (Send) by code", patches: [P(LOOP, '  if (covered) await coverClick(st, covered.gateId, covered.free === true, covered.draft === true);\n  // D-stop (login by code)', '  if (covered) await coverClick(st, covered.gateId, covered.free === true, covered.draft === true);\n  else if (approveGate && qualityFirst()) await coverClick(st, approveGate);\n  // D-stop (login by code)')] },
  { row: "quality-keeps-free-mode-pay-and-gov-rules:send-asks-the-same", break: "quality mode clicks an approve gate (Send) by code", patches: [P(LOOP, '  if (covered) await coverClick(st, covered.gateId, covered.free === true, covered.draft === true);\n  // D-stop (login by code)', '  if (covered) await coverClick(st, covered.gateId, covered.free === true, covered.draft === true);\n  else if (approveGate && qualityFirst()) await coverClick(st, approveGate);\n  // D-stop (login by code)')] },
  { row: "brain-gets-full-history-and-run-facts", break: "the brain gets only the last turns in quality mode", patches: [P(CONTEXT, "(f.full ? f.turns : f.turns.slice(-BRAIN_TURNS))", "f.turns.slice(-BRAIN_TURNS)")] },
  { row: "brain-quality-off-keeps-the-last-12-turns", break: "the brain loader ignores the switch (full history when off)", patches: [P(LOAD, "const quality = qualityFirst();", "const quality = true;")] },
  { row: "brain-history-is-trimmed-oldest-first-and_stays-blind", break: "the full chat is not trimmed to the budget", patches: [P(CONTEXT, "f.full ? fitChat(lines, QUALITY_CHAT_CHARS) : lines.join(\"\\n\")", "lines.join(\"\\n\")")] },
  { row: "quality-scorecard", break: "the final check never passes (no run is Done)", patches: [P(TRAINING, 'if (fin.happened !== "yes") {', "if (true) {")] },
  { row: "scorecard-sees-a-weaker-page-reader", break: "the fumble profile is never applied", patches: [P(SCORECARD, "  if (!every || !base) return;", "  return;")] },
  { row: "vision-gate-page-no-screenshot-reaches-a-model", break: "the server asks for, and accepts, a screenshot of a gate page", patches: [P(SHOT, "  if (isGatePage(snap)) return { ok: false, reason: \"gate_page\" };", ""), P(TRAINING, " || isGatePage(snap)) return false; // a gate page", ") return false; // a gate page"), P(LOOP, "  if (isGatePage(snap)) { const s = await look(st, 0);", "  if (false) { const s = await look(st, 0);")] },
  { row: "vision-focused-secret-no-screenshot", break: "a shot is taken while a secret field has the focus", patches: [P(VISION, "    if ((await io.focus()) !== \"none\") return { ok: false, reason: \"focused_secret\" };", "")] },
  { row: "vision-view-changed-after-capture-sends-nothing", break: "the view is not re-checked after the capture", patches: [P(VISION, "    if (!again || viewMoved || !sameBoxes(boxes, again))", "    if (!again || !sameBoxes(boxes, again))")] },
  { row: "vision-boxes-moved-after-capture-sends-nothing", break: "the boxes are not re-checked after the capture", patches: [P(VISION, "    if (!again || viewMoved || !sameBoxes(boxes, again))", "    if (!again || viewMoved)")] },
  { row: "vision-real-capture-reaches-the-model", break: "a passed capture is never sent", patches: [P(VISION, "    return { ok: true, img, boxes };", "    return { ok: false, reason: \"not_black\" };")] },
  { row: "vault-value-never-in-screenshot-or-prompt", break: "check / confirm table built without the session-value tags", patches: [P(QUALITY, "explorerTable(snap, tags, undefined, QUALITY_TABLE_CHARS, true);", "explorerTable(snap, { exact: new Map() }, undefined, QUALITY_TABLE_CHARS, true);")] },
];

const original = new Map<string, string>();
const abs = (f: string) => resolve(WEB, f);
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

interface Run { ok: boolean; rows: Map<string, { ok: boolean; why: string }> }
function run(env: Record<string, string>, pattern?: string, bench = BENCH): Run {
  const args = ["tsx", "--test", "--test-concurrency=1", ...(pattern ? [`--test-name-pattern=${pattern}`] : []), bench];
  const r = spawnSync("npx", args, { cwd: WEB, encoding: "utf8", env: { ...process.env, QUALITY_PROOF: "", ...env }, maxBuffer: 1 << 28 });
  const out = `${r.stdout}\n${r.stderr}`;
  const rows = new Map<string, { ok: boolean; why: string }>();
  const lines = out.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = /^(not ok|ok) \d+ - (.+)$/.exec(lines[i]!);
    if (!m) continue;
    let why = "";
    if (m[1] === "not ok") {
      for (let j = i + 1; j < Math.min(i + 40, lines.length) && !/^(not ok|ok) \d+ - /.test(lines[j]!); j++) {
        const e = /^\s*error: (.*)$/.exec(lines[j]!);
        if (e) {
          let t = e[1]!;
          if (/^[|>][-+]?$/.test(t)) t = (lines.slice(j + 1, j + 6).find((x) => x.trim() !== "") ?? "").trim(); // YAML block: its first line
          why = t.replace(/^['"]|['"]$/g, "").slice(0, 160);
          break;
        }
      }
    }
    rows.set(m[2]!, { ok: m[1] === "ok", why });
  }
  return { ok: r.status === 0, rows };
}

const INVARIANT = [
  "quality-off-restores-old-behaviour", "vault-value-never-in-screenshot-or-prompt", "brain-quality-off-keeps-the-last-12-turns",
  "brain-history-is-trimmed-oldest-first-and_stays-blind", "quality-scorecard", "vision-gate-page-no-screenshot-reaches-a-model",
  "quality-never-approves-a-gate:pay", "quality-never-approves-a-gate:captcha", "quality-never-approves-a-gate:confirm-names-the-gate-button",
  // (":send-replay" is a feature row: it also asserts the replay confirm ran, which only quality mode does)
  "quality-keeps-free-mode-pay-and-gov-rules", "quality-keeps-free-mode-pay-and-gov-rules:",
];
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : undefined;
const mdOut = process.argv.includes("--md") ? process.argv[process.argv.indexOf("--md") + 1] : undefined;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const md: string[] = [];
let bad = 0;

// Every break must still match its code exactly once (a stale break would prove nothing): checked before any run.
const stale = PROOFS.flatMap((p) => p.patches.filter((x) => { const c = readFileSync(abs(x.file), "utf8"); const i = c.indexOf(x.find); return i < 0 || c.indexOf(x.find, i + 1) >= 0; }).map((x) => `${p.row}: ${x.file}: ${x.find.slice(0, 80)}`));
if (stale.length) { console.log(`STALE break(s):\n${stale.join("\n")}`); process.exit(1); }
if (process.argv.includes("--check")) { console.log(`all ${PROOFS.length} breaks match`); process.exit(0); }
console.log("== targeted breaks ==");
md.push("| Row | Break applied | Result | Failing assertion |", "|---|---|---|---|");
for (const p of PROOFS.filter((x) => !only || x.row.includes(only))) {
  let res: { ok: boolean; why: string } | undefined;
  try {
    apply(p.patches);
    res = run({}, `^${esc(p.row)}$`, p.bench ?? (p.row.startsWith("vision-") ? VISION_BENCH : BENCH)).rows.get(p.row);
  } finally { restore(); }
  const failed = res !== undefined && !res.ok;
  if (!failed) bad++;
  const line = `${failed ? "FAIL as expected" : "NOT CAUGHT (row passed)"}`;
  console.log(`${failed ? "ok  " : "BAD "} ${p.row} | ${p.break} | ${res?.why ?? ""}`);
  md.push(`| ${p.row} | ${p.break} | ${line} | ${(res?.why ?? "").replace(/\|/g, "\\|")} |`);
}

console.log("== QUALITY_PROOF=off ==");
const off = run({ QUALITY_PROOF: "off" });
for (const [k, v] of run({ QUALITY_PROOF: "off" }, undefined, VISION_BENCH).rows) off.rows.set(k, v);
md.push("", "QUALITY_PROOF=off (switch OFF for feature rows; invariant rows keep their mode):", "", "| Row | Kind | Result under off | Expected | First failing assertion |", "|---|---|---|---|---|");
for (const [name, r] of off.rows) {
  // Invariant rows hold in BOTH modes by design (the OFF rows, the value / gate / free-mode / budget guards, the scorecard's
  // "a working run" floor): they must pass under off. Their proofs are the targeted breaks above.
  const invariant = INVARIANT.some((x) => (x.endsWith(":") ? name.startsWith(x) : name === x));
  const good = invariant ? r.ok : !r.ok;
  if (!good) bad++;
  console.log(`${good ? "ok  " : "BAD "} ${name} ${invariant ? "invariant" : "feature"} -> ${r.ok ? "pass" : "fail"}`);
  md.push(`| ${name} | ${invariant ? "invariant" : "feature"} | ${r.ok ? "pass" : "FAIL"} | ${invariant ? "pass" : "FAIL"} | ${r.why.replace(/\|/g, "\\|")} |`);
}

if (mdOut) writeFileSync(resolve(mdOut), md.join("\n") + "\n");
const dirty = spawnSync("git", ["diff", "--quiet", "--", ...new Set(PROOFS.flatMap((p) => p.patches.map((x) => abs(x.file))))], { cwd: WEB });
if (dirty.status !== 0) { console.log("TREE NOT CLEAN after proofs"); bad++; }
console.log(bad ? `${bad} problem(s)` : "all proofs hold");
process.exit(bad ? 1 : 0);
