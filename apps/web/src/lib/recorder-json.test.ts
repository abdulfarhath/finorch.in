/**
 * SPEC-3 M14 (D-rec1, D-rec2): Chrome DevTools Recorder JSON export and import. Pure: no database, no browser.
 * Export writes names only (session.x, file.x, UNBOUND), never a value; import reads an untrusted file, keeps only
 * `aria/` steps and never keeps typed text from the file.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { CANARY, zRecipeStep, type Recipe, type RecipeStep } from "@orchesh/shared";
import { ariaSelector, IMPORTED_PAGE, recipeToRecorder, recorderFileName, recorderToSteps, YOUR_TURN } from "./recorder-json";

const STEPS: RecipeStep[] = [
  { id: "s01", intent: "type the PAN", page: "sig_a", target: { role: "textbox", label: ["PAN", "PAN *"] }, op: "TYPE", value: "session.pan", expect: { state: "filled", no_field_error: true }, gate: null, by: "ai" },
  { id: "s02", intent: "choose the state", page: "sig_a", target: { role: "combobox", label: ["State"] }, op: "SELECT", option: "Telangana", expect: { state: "filled", no_field_error: true }, gate: null, by: "ai" },
  { id: "s03", intent: "upload the photo", page: "sig_a", target: { role: "file", label: ["Photo"] }, op: "UPLOAD", file: "file.photo", expect: { no_field_error: true }, gate: null, by: "you" },
  { id: "s04", intent: "you: captcha", page: "sig_a", gate: "CAPTCHA", by: "gate" },
  { id: "s05", intent: "press Next", page: "sig_a", target: { role: "button", label: ["Next"] }, op: "CLICK", expect: { next_page: "sig_b" }, gate: null, by: "ai" },
];
const RECIPE: Recipe = { name: "gst reg", domains: ["reg.example.in"], steps: STEPS, questions: [] };

test("export: steps are valid recipe steps (fixture check)", () => {
  for (const s of STEPS) assert.ok(zRecipeStep.safeParse(s).success, s.id);
});

test("export: navigate first, aria selectors, names only, your-turn step as a custom step", () => {
  const flow = recipeToRecorder("GST registration", RECIPE);
  assert.deepEqual(flow.steps[0], { type: "navigate", url: "https://reg.example.in/" });
  assert.deepEqual(flow.steps.map((s) => s.type), ["navigate", "change", "change", "change", "customStep", "click"]);
  const pan = flow.steps[1]!;
  assert.ok(pan.type === "change");
  assert.deepEqual(pan.selectors, [[ariaSelector("PAN", "textbox")], [ariaSelector("PAN *", "textbox")]]);
  assert.equal(pan.value, "session.pan");
  const gate = flow.steps[4]!;
  assert.ok(gate.type === "customStep");
  assert.equal(gate.name, YOUR_TURN);
  assert.deepEqual(gate.parameters, { gate: "CAPTCHA", intent: "you: captcha" });
  assert.equal(recipeToRecorder("x", RECIPE, "https://reg.example.in/start").steps[0]!.type, "navigate");
});

test("export: no real value appears anywhere in the file", () => {
  const json = JSON.stringify(recipeToRecorder("GST registration", RECIPE));
  for (const v of Object.values(CANARY)) assert.ok(!json.includes(String(v)), "a canary value leaked");
  // Every change value is a name (session.x / file.x / UNBOUND) or the fixed SELECT option of the signed recipe.
  const values = recipeToRecorder("x", RECIPE).steps.flatMap((s) => (s.type === "change" ? [s.value] : []));
  assert.deepEqual(values, ["session.pan", "Telangana", "file.photo"]);
});

test("export: a TYPE step with no value name is left out, not written with a value", () => {
  const typeNoName: RecipeStep = { ...STEPS[0]!, id: "s09", value: undefined };
  const flow = recipeToRecorder("x", { ...RECIPE, steps: [typeNoName] });
  assert.deepEqual(flow.steps.map((s) => s.type), ["navigate"]);
});

test("export file name: letters, digits and dashes only", () => {
  assert.equal(recorderFileName("GST / Reg: ABC!"), "gst-reg-abc.recorder.json");
  assert.equal(recorderFileName("***"), "subagent.recorder.json");
});

test("import of an export gives back the same steps, site and start page", () => {
  const flow = JSON.parse(JSON.stringify(recipeToRecorder("GST registration", RECIPE))) as unknown;
  const got = recorderToSteps(flow);
  assert.ok(got);
  assert.deepEqual(got.steps, STEPS);
  assert.deepEqual(got.domains, ["reg.example.in"]);
  assert.equal(got.startUrl, "https://reg.example.in/");
  assert.equal(got.name, "GST registration");
  assert.equal(got.skipped, 0);
});

test("import: a bad file is refused (null), never thrown", () => {
  for (const bad of [null, 42, "text", [], {}, { steps: [] }, { title: "x" }, { steps: "nope" }, { steps: Array(501).fill({ type: "navigate", url: "https://a.in/" }) }]) {
    assert.equal(recorderToSteps(bad), null, JSON.stringify(bad).slice(0, 40));
  }
});

test("import of a foreign recording: aria steps only, no typed text kept, http sites and unknown steps left out", () => {
  const foreign = {
    title: "my flow",
    steps: [
      { type: "setViewport", width: 800, height: 600 },
      { type: "navigate", url: "http://evil.example.com/" },
      { type: "navigate", url: "https://portal.example.in/login" },
      { type: "click", selectors: [["#login"], ["xpath//button"]], offsetX: 1, offsetY: 1 },
      { type: "change", selectors: [["aria/Name[role=\"textbox\"]"]], value: "Ravi Kumar" },
      { type: "change", selectors: [["aria/PAN"], ["#pan"]], value: "ZZXPA0001Z" },
      { type: "click", selectors: [["aria/Continue[role=\"button\"]"]], offsetX: 2, offsetY: 3 },
      { type: "customStep", name: "someone.else", parameters: {} },
    ],
  };
  const got = recorderToSteps(foreign);
  assert.ok(got);
  assert.deepEqual(got.domains, ["portal.example.in"]);
  assert.equal(got.startUrl, "https://portal.example.in/login");
  assert.equal(got.skipped, 4, "viewport, http navigate, css-only click, foreign custom step");
  assert.deepEqual(got.steps.map((s) => [s.op, s.target?.label[0], s.page]), [
    ["TYPE", "Name", IMPORTED_PAGE], ["TYPE", "PAN", IMPORTED_PAGE], ["CLICK", "Continue", IMPORTED_PAGE],
  ]);
  // Typed text from the file is never kept: every TYPE step asks for a value.
  assert.deepEqual(got.steps.filter((s) => s.op === "TYPE").map((s) => s.value), ["UNBOUND", "UNBOUND"]);
  const json = JSON.stringify(got);
  assert.ok(!json.includes("Ravi Kumar") && !json.includes("ZZXPA0001Z"), "no typed value in the steps");
  for (const s of got.steps) assert.ok(zRecipeStep.safeParse(s).success, s.id);
});

test("import: labels, options and titles shaped like personal data are dropped", () => {
  const got = recorderToSteps({
    title: CANARY.CANARY_AADHAAR_1,
    steps: [
      { type: "navigate", url: "https://portal.example.in/" },
      { type: "click", selectors: [[`aria/${CANARY.CANARY_MOBILE_1}`]] },
      { type: "change", selectors: [["aria/State[role=\"combobox\"]"]], value: "ZZXPA0001Z" },
    ],
  });
  assert.ok(got);
  assert.equal(got.name, undefined, "a PII-shaped title is not the name");
  assert.equal(got.steps.length, 1, "the click named by a mobile number is left out");
  assert.equal(got.steps[0]!.op, "SELECT");
  assert.equal(got.steps[0]!.option, undefined);
  assert.equal(got.steps[0]!.value, "UNBOUND");
});

test("fix3 L-b: an imported upload's slot drops identifier words of its label (no raw nameFrom)", () => {
  const got = recorderToSteps({
    title: "up",
    steps: [
      { type: "navigate", url: "https://portal.example.in/" },
      { type: "change", selectors: [["aria/Upload GSTR-2B 27ABCDE1234F1Z5[role=\"file\"]"]], value: "C:\\fakepath\\x.pdf" },
    ],
  });
  const up = got?.steps.find((s) => s.op === "UPLOAD");
  assert.ok(up, "an upload step was imported");
  assert.ok(up.file && !/27abcde|1234/.test(up.file), `slot: ${up.file}`);
});
