// M10 I5 (b): auto-continue at a LOGIN / OTP / CAPTCHA gate. Pure decision over local, value-blind looks at the run
// tab: the gate's field was seen, is gone now, the page moved (path or fingerprint), and stayed so for AUTO_STABLE_MS.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mayAutoContinue } from "@orchesh/shared";
import { AUTO_STABLE_MS, autoContinueStep, type AutoWatch, type GateLook } from "./auto-continue.ts";

const loginPage: GateLook = { path: "/login", sig: "L", kinds: ["LOGIN"], controls: 4 };
const inbox: GateLook = { path: "/inbox", sig: "I", kinds: [], controls: 30 };

/** Runs looks at the given times; returns the time it fired, or undefined. */
function run(kind: string, looks: [number, GateLook | null][]): number | undefined {
  let w: AutoWatch = { kind };
  for (const [t, look] of looks) {
    const r = autoContinueStep(w, look, t);
    w = r.w;
    if (r.fire) return t;
  }
  return undefined;
}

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
