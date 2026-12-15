/**
 * M12 J3 / J4 / J6 (D-cc2, D-cc1, D-cc7): the approve gate's cards and saved step, the login fill's cards, and the
 * grep-style privacy checks: a secret (password) never reaches a model input, a log line or a card.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { isSecretName, zRecipeStep } from "@orchesh/shared";
import { zTemplateAction } from "../../components/templates/actions";
import { text } from "../../components/templates/schemas";
import { approveCard, clickedWords, declinedWords, filledLoginCard, lookAgainWords, passwordLabel, reaskWords } from "./hands-cards";
import { approveRunOk, secretSaveOk, secretsToForget } from "./hands-rules";
import { approveStep, approveTargetFor, approveTargetOf, gateStep } from "./step-saver";

const RUN = "0192f3a4-0000-7000-8000-000000000001";
const GATE = "0192f3a4-0000-7000-8000-000000000002";

test("J3: the approve card asks 'Click <label> on <site>?' with code-built Yes / No buttons", () => {
  const c = approveCard(RUN, GATE, { label: "Submit" }, "services.gst.gov.in");
  const d = text.data.parse(c.data);
  assert.match(d.markdown, /^Click \*\*Submit\*\* on .+\?$/);
  assert.deepEqual(d.buttons?.map((b) => b.label), ["Yes", "No, do this instead"]);
  assert.deepEqual(d.buttons?.[0]?.action, { type: "approve_click", runId: RUN, gateId: GATE });
  assert.deepEqual(d.buttons?.[1]?.action, { type: "reject_click", runId: RUN, gateId: GATE });
  assert.match(approveCard(RUN, GATE, {}, null).data ? JSON.stringify(approveCard(RUN, GATE, {}, null).data) : "", /the submit button/);
});

test("J3: the actions are strict: Yes carries ids only; No may carry the user's words (max 400)", () => {
  assert.equal(zTemplateAction.safeParse({ type: "approve_click", runId: RUN, gateId: GATE }).success, true);
  assert.equal(zTemplateAction.safeParse({ type: "approve_click", runId: RUN, gateId: GATE, page_sig: "x" }).success, false);
  assert.equal(zTemplateAction.safeParse({ type: "reject_click", runId: RUN, gateId: GATE, words: "change the date first" }).success, true);
  assert.equal(zTemplateAction.safeParse({ type: "reject_click", runId: RUN, gateId: GATE, words: "x".repeat(401) }).success, false);
  assert.equal(zTemplateAction.safeParse({ type: "missing_data_submit", runId: RUN, values: [], fileKeys: [], keep: true }).success, true);
});

test("J3: the answer words name the control, never anything else", () => {
  assert.equal(clickedWords({ label: "Send" }), "I clicked Send.");
  assert.match(reaskWords({ label: "Submit" }), /did not click Submit/);
  assert.match(declinedWords(true), /instead/);
});

test("D-stop5: a press code could not make (the page changed) asks nothing: it looks again, no Yes", () => {
  const w = lookAgainWords({ label: "Submit" });
  assert.match(w, /did not click Submit yet/);
  assert.doesNotMatch(w, /Yes|card/i);
});

test("J3: an approve gate is saved as a SUBMIT gate step with its control; replay reads the control back", () => {
  const base = gateStep("s05", "SUBMIT", "0123456789abcdef");
  const s = approveStep(base, { kind: "SUBMIT", target: { role: "button", label: "Submit" } });
  assert.equal(zRecipeStep.safeParse(s).success, true);
  assert.equal(s.gate, "SUBMIT");
  assert.deepEqual(s.target, { role: "button", label: ["Submit"] });
  assert.deepEqual(approveTargetOf(s), { role: "button", label: "Submit" });
  const keyed = approveStep(base, { kind: "SUBMIT", target: { role: "button", key: "btn_file" } });
  assert.deepEqual(approveTargetOf(keyed), { role: "button", key: "btn_file" });
  // Never for another kind; a plain gate step has no control, so replay asks nothing (your-turn card as before).
  const pay = approveStep(gateStep("s06", "PAYMENT", "0123456789abcdef"), { kind: "PAYMENT", target: { role: "button", label: "Pay now" } });
  assert.equal(pay.target, undefined);
  assert.equal(approveTargetOf(pay), undefined);
  assert.equal(approveTargetOf(base), undefined);
});

test("J4: the login cards hold no value: one sentence and the code-built [I signed in] button", () => {
  const withCaptcha = text.data.parse(filledLoginCard(RUN, "services.gst.gov.in", true).data);
  assert.match(withCaptcha.markdown, /^I filled your login\. Type the captcha and press Login, then press \*\*.+\*\*\.$/);
  assert.deepEqual(withCaptcha.buttons?.[0]?.action, { type: "continue", runId: RUN });
  const plain = text.data.parse(filledLoginCard(RUN, "mail.example.com", false).data);
  assert.doesNotMatch(plain.markdown, /captcha/);
  assert.match(passwordLabel("services.gst.gov.in"), /^Password for /);
});

// ── grep-style privacy checks (R2 / R3 with D-cc1) ─────────────────────────────────────────────────────────────

const ROOT = join(import.meta.dirname, "../../../../..");
const WEB = join(ROOT, "apps/web/src");
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  if (n === "node_modules" || n === ".next") return [];
  return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
});
const src = (p: string) => readFileSync(join(ROOT, p), "utf8");

test("J4: only the typing paths decrypt a value (and so a secret)", () => {
  const callers = files(WEB).filter((f) => /\breadValueForTyping\(|\bvalueToType\(/.test(readFileSync(f, "utf8"))).map((f) => relative(ROOT, f)).sort();
  assert.deepEqual(callers, [
    "apps/web/src/app/api/extension/runs/[runId]/sheet/copy/route.ts", // prepare copy: refuses a secret (below)
    "apps/web/src/lib/connections/server.ts", // C1 (D-conn1): a connector send tool's value, typed by code: refuses a secret (below)
    "apps/web/src/lib/engine/gate-card-write.ts", // panel spec 4: the draft card shows the user's own message on their card: refuses a secret (below)
    "apps/web/src/lib/engine/loop.ts", // D-stop: the replay's login fill (secret_fill only, below)
    "apps/web/src/lib/engine/swapin.ts", // replay swap-in: refuses a secret bind (below); training's valueToType
    "apps/web/src/lib/engine/training.ts", // the AI's TYPE (never a secret name) and the login fill (secret_fill only)
    "apps/web/src/lib/workflows/scope.ts", // D-wf1: a workflow block's value by name, read by code: refuses a secret (below)
  ]);
  assert.match(src("apps/web/src/lib/engine/gate-card-write.ts"), /if \(!isSessionValueName\(name\) \|\| isSecretName\(name\)\) return null;\n\s*return valueToType/);
  assert.match(src("apps/web/src/lib/workflows/scope.ts"), /if \(!isSessionValueName\(name\) \|\| isSecretName\(name\)\) return null;\n\s*const v = await readValueForTyping/);
  assert.match(src("apps/web/src/app/api/extension/runs/[runId]/sheet/copy/route.ts"), /isSecretName\(bind\)/);
  assert.match(src("apps/web/src/lib/engine/swapin.ts"), /isSecretName\(bind\)\) throw new SwapInError/);
  assert.match(src("apps/web/src/lib/connections/server.ts"), /getValue: \(name\) => \(isSecretName\(name\) \? Promise\.resolve\(null\) : run\(\(tx\) => valueToType\(/); // D-rev13: one short tx per read
  assert.match(src("apps/web/src/lib/connections/run-tool.ts"), /if \(!n \|\| isSecretName\(n\)\) return null;/);
});

test("D-stop: the replay's saved password leaves loop.ts only as the secret_fill frame's extra; no sink names it", () => {
  const t = src("apps/web/src/lib/engine/loop.ts");
  const lines = t.split("\n").filter((l) => /\bsecret\b(?! fill)|\bvalue\b.*secret_fill|secret_fill.*\bvalue\b/.test(l) && !/^\s*(\/\/|\*|\/\*\*)/.test(l));
  assert.ok(lines.length > 0);
  for (const l of lines) {
    assert.doesNotMatch(l, /console\.|writeReplayCard|textCard|brainEvent|audit\(|logErr|saveState|keepRule/, `secret near a sink: ${l.trim()}`);
  }
  assert.match(t, /sendToRun\(st\.runId, \{ t: "secret_fill", page_sig: snap\.page_sig, host, value_ttl_ms: VALUE_TTL_MS \}, extra\)/);
  assert.match(t, /extra\.value = undefined;/);
  // Only the page's own host names the password (A's never goes to B), and only on a LOGIN page with one password box.
  assert.match(t, /valueToType\(t, scope, secretNameFor\(host\)\)/);
  assert.match(t, /if \(!scan\.gates\.some\(\(g\) => g\.kind === G\.LOGIN\) \|\| !loginBox\(snap, scan\)\) return;/);
});

test("J4: the secret leaves training only as the secret_fill frame's extra; no log line names it", () => {
  const t = src("apps/web/src/lib/engine/training.ts");
  // Every line that mentions the decrypted secret variable or the fill value is one of these known lines.
  const lines = t.split("\n").filter((l) => /\bsecret\b(?! fill)|\bvalue\b.*secret_fill|secret_fill.*\bvalue\b/.test(l) && !/^\s*(\/\/|\*|\/\*\*)/.test(l));
  for (const l of lines) {
    assert.doesNotMatch(l, /console\.|appendRunCard|textCard|explore\(|brainEvent|auditAs|lastError|hints|keepRule/, `secret near a sink: ${l.trim()}`);
  }
  assert.match(t, /sendToRun\(l\.runId, \{ t: "secret_fill", page_sig: pageSig, host, value_ttl_ms: VALUE_TTL_MS \}, extra\)/);
  assert.match(t, /extra\.value = undefined;/);
  // The AI may not type or ask a secret: ASK and TYPE of a secret name open the LOGIN gate (D-stop) before anything is read; the
  // gate's code fills it (secret_fill only), and loginGate itself reads no value.
  assert.equal((t.match(/if \(isSecretName\(name\)\) return loginGate\(l, intent\);/g) ?? []).length, 2);
  const lg = t.slice(t.indexOf("async function loginGate("), t.indexOf("}\n", t.indexOf("async function loginGate(")));
  assert.match(lg, /await openTrainingGate\(l, "LOGIN", \{ announce: true, intent \}\);/);
  assert.doesNotMatch(lg, /valueToType|loginPassword|readPassword|sendSecret/, "loginGate reads no value");
  for (const f of files(WEB)) for (const l of readFileSync(f, "utf8").split("\n")) {
    if (/console\.(log|warn|error|info)/.test(l)) assert.doesNotMatch(l, /secret(?!_fill|_filled)|password/i, `${relative(ROOT, f)}: ${l.trim()}`);
  }
});

test("J4: no model input lists a secret's name, and the order extraction never looks for one", () => {
  // CORE2-1: the explorer's names are the RUN's (runValueNames); the secret filter is the same.
  assert.match(src("apps/web/src/lib/engine/explorer.ts"), /runValueNames\(tx, input\.runId\)\)\.filter\(\(v\) => !isSecretName\(v\.name\)\)/);
  assert.match(src("packages/db/src/run-values.ts"), /binds: \[\.\.\.own\.map\(\(r\) => \(\{ bind: r\.bind, hash: r\.hash! \}\)\), \.\.\.prof\]\.filter\(\(b\) => !isSecretName\(b\.bind\)\)/);
  assert.match(src("apps/web/src/lib/engine/training.ts"), /!isSecretName\(i\.name\) && !tried\.has\(i\.name\)/);
  assert.match(src("packages/db/src/work-sessions.ts"), /binds: rows\.filter\(\(r\) => !isSecretName\(r\.bind\)\)/);
  // The brain and the ai-proxy never read a session value (ai-proxy decrypts only the user's own API key).
  for (const dir of ["apps/web/src/lib/brain", "packages/ai-proxy/src"]) {
    for (const f of files(join(ROOT, dir))) assert.doesNotMatch(readFileSync(f, "utf8"), /readValueForTyping|valueToType|piiVault/, relative(ROOT, f));
  }
});

test("J4: the secret names the code uses are secrets", () => {
  assert.equal(isSecretName("session.password_services_gst_gov_in"), true);
});

test("J6: steering a live run cuts the step in flight; 'aborted' is no failed try and no snapshot follows", async () => {
  const { NO_SNAPSHOT, zExecFailure } = await import("./frames");
  assert.equal(zExecFailure.safeParse("aborted").success, true);
  assert.equal(NO_SNAPSHOT.has("aborted"), true);
  const t = src("apps/web/src/lib/engine/training.ts");
  const steer = t.slice(t.indexOf("export async function steerRun"), t.indexOf("export async function turnTraining"));
  assert.match(steer, /if \(done === "keep"\) \{\n\s+await abortCurrentStep\(tx, runId\);/);
  assert.match(t, /export async function abortCurrentStep\(tx: Tx, runId: string\): Promise<boolean>/);
  assert.match(t, /if \(failure === "aborted"\) \{[\s\S]{0,400}clearInFlight\(l, `[^`]+`, false\);[\s\S]{0,80}askSnapshot\(l\)/);
  const bg = src("apps/extension/src/background.ts");
  assert.match(bg, /if \(msg\.t === "abort_step"\) return void abortStep\(msg\.run_id\);/, "not queued behind the act it cuts");
  assert.match(bg, /if \(failure === "aborted"\) return void send\(\{ t: "result", ok: false, failure \}\);/);
});

// ── D-rev12: review fixes ──────────────────────────────────────────────────────────────────────────────────────

test("D-rev12 (1): the password is named and asked for by the login page's own host, not the run's first site", () => {
  const t = src("apps/web/src/lib/engine/training.ts");
  const calls = t.match(/secretNameFor\([^)]*\)/g) ?? [];
  assert.ok(calls.length >= 2);
  for (const c of calls) assert.equal(c, "secretNameFor(host)", c);
  assert.doesNotMatch(t, /passwordLabel\(site\)/);
  assert.match(t, /passwordLabel\(host\)/);
  assert.match(t, /const host = pageHost\(l\.host\)/);
  assert.match(t, /t: "secret_fill", page_sig: pageSig, host, value_ttl_ms: VALUE_TTL_MS \}, extra\)/);
});

test("D-rev12 (2): a password is saved only for a live training run that asked for it", () => {
  const asked = ["session.password_b_example_in"];
  const live = { mode: "training", status: "waiting_human", asked };
  assert.equal(secretSaveOk(live, asked[0]!), true);
  assert.equal(secretSaveOk(undefined, asked[0]!), false, "no run");
  assert.equal(secretSaveOk({ ...live, mode: "replay" }, asked[0]!), false);
  for (const status of ["done", "failed", "stopped"]) assert.equal(secretSaveOk({ ...live, status }, asked[0]!), false, status);
  assert.equal(secretSaveOk(live, "session.password_other_in"), false, "not asked in this run");
  // The checks run BEFORE the save (an early return after the save kept the password forever).
  const a = src("apps/web/src/app/(app)/chat/actions.ts");
  const md = a.slice(a.indexOf('case "missing_data_submit"'), a.indexOf('case "approve_click"'));
  assert.ok(md.indexOf("secretsGiven(") > 0 && md.indexOf("secretsGiven(") < md.indexOf("submitMissingData("));
});

test("D-rev12 (2): at the run end every password asked or given in the run is cleared unless the user kept it", () => {
  assert.deepEqual(secretsToForget({ secretAsked: ["session.password_a", "session.password_b"], dropSecrets: ["session.password_c"], keepSecrets: ["session.password_b"] }).sort(),
    ["session.password_a", "session.password_c"]);
  assert.deepEqual(secretsToForget({}), []);
  assert.deepEqual(secretsToForget(undefined), []);
  assert.match(src("apps/web/src/lib/task-end.ts"), /const drop = secretsToForget\(r\.ls\.training\)/);
});

test("D-rev12 (3): an approve label that holds a session value is never kept (only role + key, else no approve)", () => {
  const isValue = (s: string) => s.includes("29ABCDE1234F1Z5");
  assert.deepEqual(approveTargetFor({ role: "button", label: "Submit" }, isValue), { role: "button", label: "Submit" });
  assert.deepEqual(approveTargetFor({ role: "button", label: "File return for 29ABCDE1234F1Z5", key: "btn_file" }, isValue), { role: "button", key: "btn_file" });
  assert.equal(approveTargetFor({ role: "button", label: "File return for 29ABCDE1234F1Z5" }, isValue), undefined);
  assert.equal(approveTargetFor({ role: "button", label: "Submit", secret: true }, isValue), undefined);
  assert.match(src("apps/web/src/lib/engine/training.ts"), /approveTarget\(o\.target, \(s\) => held\.has\(textHash\(s\)\)\)/);
});

test("D-rev12 (5): Yes is taken only while the run runs or waits for the user (not paused, taken over or parked)", () => {
  assert.equal(approveRunOk("waiting_human", undefined), true);
  assert.equal(approveRunOk("running", undefined), true);
  for (const s of ["paused", "queued", "ready_to_submit", "done", "failed", "stopped"]) assert.equal(approveRunOk(s, undefined), false, s);
  assert.equal(approveRunOk("waiting_human", "pause"), false);
  assert.equal(approveRunOk("waiting_human", "take_over"), false);
  assert.match(src("apps/web/src/lib/engine/approve.ts"), /!approveRunOk\(r\.status, r\.ls\.training\?\.held\)/);
});

test("D-rev12 (6): only a button or a link becomes an approve gate; a checkbox gets the your-turn card", () => {
  assert.equal(approveTargetFor({ role: "checkbox", label: "I declare" }, () => false), undefined);
  assert.deepEqual(approveTargetFor({ role: "link", label: "Send" }, () => false), { role: "link", label: "Send" });
  const base = gateStep("s05", "SUBMIT", "0123456789abcdef");
  const box = approveStep(base, { kind: "SUBMIT", target: { role: "checkbox", label: "I declare" } });
  assert.equal(box.target, undefined);
  assert.equal(approveTargetOf({ ...base, target: { role: "checkbox", label: ["I declare"] } }), undefined);
});
