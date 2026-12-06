// M10 I5 (b): auto-continue at a LOGIN / OTP / CAPTCHA gate. Pure decision over local, value-blind looks at the run
// tab: the gate's field was seen, is gone now, the page moved (path or fingerprint), and stayed so for AUTO_STABLE_MS.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mayAutoContinue } from "@orchesh/shared";
import { AUTO_STABLE_MS, autoContinueStep, noteUserInput, type AutoWatch, type GateLook, type UserInput } from "./auto-continue.ts";

const loginPage: GateLook = { path: "/login", sig: "L", kinds: ["LOGIN"], controls: 4 };
const inbox: GateLook = { path: "/inbox", sig: "I", kinds: [], controls: 30 };

/** One step of a scenario: a look at the run tab, or a trusted user input reported by the content script. */
type Ev = [number, GateLook | null] | [number, "user", UserInput];

/**
 * Runs the events at the given times; returns every time it fired. `armed` (default) = the user typed into the secret
 * field at time 0 (a trusted input while the field was on the page), as in a real sign-in.
 */
function fires(kind: string, evs: Ev[], armed = true): number[] {
  let w: AutoWatch = { kind };
  if (armed) w = noteUserInput(w, "secret", 0);
  const out: number[] = [];
  for (const ev of evs) {
    if (ev.length === 3) { w = noteUserInput(w, ev[2], ev[0]); continue; }
    const r = autoContinueStep(w, ev[1], ev[0]);
    w = r.w;
    if (r.fire) out.push(ev[0]);
  }
  return out;
}
/** The first time it fired, or undefined. */
const run = (kind: string, evs: Ev[], armed = true): number | undefined => fires(kind, evs, armed)[0];

test("I5 only LOGIN, OTP and CAPTCHA auto-continue; SUBMIT and PAYMENT never (D-108)", () => {
  for (const k of ["LOGIN", "OTP", "CAPTCHA"]) assert.equal(mayAutoContinue(k), true, k);
  for (const k of ["SUBMIT", "PAYMENT", "DSC", "EVC", "AADHAAR", "GSK", "BLOCKED", undefined, null]) assert.equal(mayAutoContinue(k), false, String(k));
  const fired = run("SUBMIT", [[0, { ...loginPage, kinds: ["SUBMIT"] }], [1000, inbox], [2000, inbox], [4000, inbox]]);
  assert.equal(fired, undefined);
});

test("I5 login done: the password field is gone, the path moved, stable for 1.5 s -> continue once", () => {
  const fired = run("LOGIN", [[0, loginPage], [1000, loginPage], [2000, inbox], [3000, inbox], [3600, inbox]]);
  assert.equal(fired, 3600);
  assert.ok(3000 - 2000 < AUTO_STABLE_MS && 3600 - 2000 >= AUTO_STABLE_MS);
});

test("I5 not yet stable: a page that changes again restarts the wait", () => {
  const other: GateLook = { path: "/inbox", sig: "J", kinds: [], controls: 30 };
  assert.equal(run("LOGIN", [[0, loginPage], [1000, inbox], [2000, other], [3000, other]]), undefined);
  assert.equal(run("LOGIN", [[0, loginPage], [1000, inbox], [2000, other], [3000, other], [3600, other]]), 3600);
});

test("I5 still on the login form (wrong password, error shown) never continues", () => {
  const error: GateLook = { path: "/login", sig: "L2", kinds: ["LOGIN"], controls: 5 };
  assert.equal(run("LOGIN", [[0, loginPage], [1000, error], [3000, error], [6000, error]]), undefined);
});

test("I5 the same page with the field gone but nothing moved does not count", () => {
  const same: GateLook = { path: "/login", sig: "L", kinds: [], controls: 4 };
  assert.equal(run("LOGIN", [[0, loginPage], [1000, same], [3000, same]]), undefined);
});

test("I5 a fingerprint change on the same path counts (single-page apps)", () => {
  const app: GateLook = { path: "/login", sig: "APP", kinds: [], controls: 40 };
  assert.equal(run("LOGIN", [[0, loginPage], [1000, app], [2600, app]]), 2600);
});

test("I5 a blank or loading page (fewer than 2 controls) does not count", () => {
  const blank: GateLook = { path: "/home", sig: "B", kinds: [], controls: 0 };
  assert.equal(run("LOGIN", [[0, loginPage], [1000, blank], [3000, blank], [5000, blank]]), undefined);
});

test("I5 no look (tab gone, outside the allowed sites) resets the wait", () => {
  assert.equal(run("LOGIN", [[0, loginPage], [1000, inbox], [2000, null], [3000, inbox], [4000, inbox]]), undefined);
});

test("I5 the gate's field must have been seen first (a gate opened on a guarded link)", () => {
  // Never saw the LOGIN field: a new page is not proof the user signed in.
  assert.equal(run("LOGIN", [[0, inbox], [1000, { ...inbox, sig: "I2" }], [3000, { ...inbox, sig: "I2" }]]), undefined);
  // Saw it on the next page, then it went away: continue.
  assert.equal(run("LOGIN", [[0, inbox], [1000, loginPage], [2000, inbox], [3600, inbox]]), 3600);
});

test("I5 login -> OTP page: the LOGIN field is gone (an OTP gate follows from the server's check)", () => {
  const otp: GateLook = { path: "/otp", sig: "O", kinds: ["OTP"], controls: 3 };
  assert.equal(run("LOGIN", [[0, loginPage], [1000, otp], [2600, otp]]), 2600);
  assert.equal(run("OTP", [[0, otp], [1000, otp], [3000, otp]]), undefined);
  assert.equal(run("OTP", [[0, otp], [1000, inbox], [2600, inbox]]), 2600);
});

// ── D-rev11: the page alone never ends a gate (R4) ─────────────────────────────────────────────────────────────

test("D-rev11 no user input: a real-looking sign-in never fires (an SPA re-render, a redirect by the page)", () => {
  assert.equal(run("LOGIN", [[0, loginPage], [1000, inbox], [3000, inbox], [9000, inbox]], false), undefined);
});

test("D-rev11 a press alone (click on a 'Login with OTP' tab, the field still empty) never fires", () => {
  const otpTab: GateLook = { path: "/login", sig: "LOTP", kinds: ["OTP"], controls: 6 };
  assert.equal(run("LOGIN", [[0, loginPage], [500, "user", "press"], [1000, otpTab], [3000, otpTab], [9000, otpTab]], false), undefined);
  const plain: GateLook = { path: "/login", sig: "TAB2", kinds: [], controls: 6 };
  assert.equal(run("LOGIN", [[0, loginPage], [500, "user", "press"], [1000, plain], [3000, plain]], false), undefined);
});

test("D-rev11 typing or a submit AFTER the field was gone does not count (tab switch, then 'Send OTP')", () => {
  const otpTab: GateLook = { path: "/login", sig: "LOTP", kinds: [], controls: 6 };
  assert.equal(run("LOGIN", [[0, loginPage], [500, "user", "press"], [1000, otpTab], [4000, "user", "submit"], [4500, otpTab], [6500, otpTab]], false), undefined);
});

test("D-rev11 a failed try re-renders the form: the old proof is dropped, the next real sign-in fires", () => {
  const error: GateLook = { path: "/login", sig: "L2", kinds: ["LOGIN"], controls: 5 };
  // typed + submitted, the form came back with an error, then the user only clicks a tab: no fire.
  const tab: GateLook = { path: "/login", sig: "TAB", kinds: [], controls: 6 };
  assert.equal(run("LOGIN", [[0, loginPage], [300, "user", "submit"], [750, error], [1500, "user", "press"], [2250, tab], [5000, tab]], false), undefined);
  // the user types the password again and signs in: fires.
  assert.equal(run("LOGIN", [[0, loginPage], [300, "user", "submit"], [750, error], [1200, "user", "secret"], [1400, "user", "submit"], [2250, inbox], [3750, inbox]], false), 3750);
});

test("D-rev11 real sign-in: key presses, a submit while the field shows, a new page -> fires exactly once", () => {
  const t = fires("LOGIN", [
    [0, loginPage], [200, "user", "press"], [600, "user", "submit"], [750, loginPage], [1500, inbox], [2250, inbox], [3000, inbox], [3750, inbox], [6000, inbox],
  ], false);
  assert.deepEqual(t, [3000]);
});

test("D-rev11 a submit that the next look already shows done still counts (within one look)", () => {
  // The page moved within the same 0.75 s as the submit: the content script message arrives just after the look.
  assert.equal(run("LOGIN", [[0, loginPage], [700, inbox], [900, "user", "submit"], [1400, inbox], [2900, inbox]], false), 2900);
});
