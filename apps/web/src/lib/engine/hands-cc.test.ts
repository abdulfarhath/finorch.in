/**
 * M12 J3 / J4 / J6 (D-cc2, D-cc1, D-cc6): the approve gate's cards and saved step, the login fill's cards, and the
 * grep-style privacy checks: a secret (password) never reaches a model input, a log line or a card.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { isSecretName, zRecipeStep } from "@orchesh/shared";
import { zTemplateAction } from "../../components/templates/actions";
import { text } from "../../components/templates/schemas";
import { approveCard, clickedWords, declinedWords, filledLoginCard, passwordLabel, reaskWords } from "./hands-cards";
import { approveStep, approveTargetOf, gateStep } from "./step-saver";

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
    "apps/web/src/lib/engine/swapin.ts", // replay swap-in: refuses a secret bind (below); training's valueToType
    "apps/web/src/lib/engine/training.ts", // the AI's TYPE (never a secret name) and the login fill (secret_fill only)
  ]);
  assert.match(src("apps/web/src/app/api/extension/runs/[runId]/sheet/copy/route.ts"), /isSecretName\(bind\)/);
  assert.match(src("apps/web/src/lib/engine/swapin.ts"), /isSecretName\(bind\)\) throw new SwapInError/);
});

test("J4: the secret leaves training only as the secret_fill frame's extra; no log line names it", () => {
  const t = src("apps/web/src/lib/engine/training.ts");
  // Every line that mentions the decrypted secret variable or the fill value is one of these known lines.
  const lines = t.split("\n").filter((l) => /\bsecret\b(?! fill)|\bvalue\b.*secret_fill|secret_fill.*\bvalue\b/.test(l) && !/^\s*(\/\/|\*|\/\*\*)/.test(l));
  for (const l of lines) {
    assert.doesNotMatch(l, /console\.|appendRunCard|textCard|explore\(|brainEvent|auditAs|lastError|hints|keepRule/, `secret near a sink: ${l.trim()}`);
  }
  assert.match(t, /sendToRun\(l\.runId, \{ t: "secret_fill", page_sig: pageSig, value_ttl_ms: VALUE_TTL_MS \}, extra\)/);
  assert.match(t, /extra\.value = undefined;/);
  // The AI may not name a secret: ASK and TYPE of a secret name are refused before anything is read.
  assert.equal((t.match(/if \(isSecretName\(name\)\) \{ await failTry\(l, SECRET_NOTE\(intent\)\); return "again"; \}/g) ?? []).length, 2);
  for (const f of files(WEB)) for (const l of readFileSync(f, "utf8").split("\n")) {
    if (/console\.(log|warn|error|info)/.test(l)) assert.doesNotMatch(l, /secret(?!_fill|_filled)|password/i, `${relative(ROOT, f)}: ${l.trim()}`);
  }
});

test("J4: no model input lists a secret's name, and the order extraction never looks for one", () => {
  assert.match(src("apps/web/src/lib/engine/explorer.ts"), /sessionValueNames\(tx, input\.sessionId\)\)\.filter\(\(v\) => !isSecretName\(v\.name\)\)/);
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
