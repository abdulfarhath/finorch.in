/**
 * M12 J3 / J4 / J6 (D-cc1, D-cc2, D-cc7): the shared rules and frames of the "hands" lane.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { isSecretName, secretNameFor } from "./value-names.ts";
import { APPROVE_GATES, mayApprove, zClientFrame, zServerFrame } from "./ext-protocol.ts";

test("J4: a password value name is a secret; ordinary names are not", () => {
  for (const n of ["session.password", "session.password_gst_gov_in", "session.login_password", "session.passcode", "session.portal_pwd"]) {
    assert.equal(isSecretName(n), true, n);
  }
  for (const n of ["session.pan", "session.username", "session.user_id", "session.pincode", "session.passport_no", "file.password", "password"]) {
    assert.equal(isSecretName(n), false, n);
  }
});

test("J4: the secret name of a site is one valid session name, per host", () => {
  const a = secretNameFor("services.gst.gov.in");
  assert.equal(a, "session.password_services_gst_gov_in");
  assert.equal(isSecretName(a), true);
  assert.notEqual(secretNameFor("mail.google.com"), a);
  const long = secretNameFor(`${"a".repeat(80)}.example.com`);
  assert.match(long, /^session\.[a-z][a-z0-9_]{0,59}$/);
  assert.equal(isSecretName(long), true);
  assert.equal(secretNameFor(undefined), "session.password");
  assert.equal(secretNameFor("WWW.Example.COM:443"), "session.password_www_example_com");
});

test("J3: only SUBMIT is approvable; PAYMENT, OTP, CAPTCHA, signing and LOGIN never", () => {
  assert.deepEqual([...APPROVE_GATES], ["SUBMIT"]);
  assert.equal(mayApprove("SUBMIT"), true);
  for (const k of ["PAYMENT", "OTP", "CAPTCHA", "DSC", "EVC", "AADHAAR", "GSK", "LOGIN", "BLOCKED", "", null, undefined]) {
    assert.equal(mayApprove(k), false, String(k));
  }
});

test("J3: approve_click frame names the element by role + label and the page, never an id alone", () => {
  const ok = zServerFrame.safeParse({ t: "approve_click", run_id: "r", seq: 1, page_sig: "0123456789abcdef", target: { role: "button", label: "Submit" } });
  assert.equal(ok.success, true);
  assert.equal(zServerFrame.safeParse({ t: "approve_click", run_id: "r", seq: 1, page_sig: "0123456789abcdef", target: { role: "button" } }).success, false, "label or key needed");
  assert.equal(zServerFrame.safeParse({ t: "approve_click", run_id: "r", seq: 1, page_sig: "bad", target: { role: "button", label: "Submit" } }).success, false);
  const back = zClientFrame.safeParse({ t: "approved", run_id: "r", seq: 2, ok: false, failure: "page_changed" });
  assert.equal(back.success, true);
});

test("J4: secret_fill carries no value field in its schema (the value is a top-level extra, like `do`)", () => {
  const f = zServerFrame.safeParse({ t: "secret_fill", run_id: "r", seq: 1, page_sig: "0123456789abcdef", host: "b.example.in", value: "hunter2" });
  assert.equal(f.success, true);
  assert.equal("value" in (f.success ? f.data : {}), false, "zod strips the value: it never reaches a logged frame copy");
  assert.equal(zClientFrame.safeParse({ t: "secret_filled", run_id: "r", seq: 3, ok: true }).success, true);
});

test("D-rev12 (1): secret_fill names the login page's host; no host, a port or a path is refused", () => {
  const base = { t: "secret_fill", run_id: "r", seq: 1, page_sig: "0123456789abcdef" };
  assert.equal(zServerFrame.safeParse(base).success, false, "the host is required");
  assert.equal(zServerFrame.safeParse({ ...base, host: "b.example.in" }).success, true);
  for (const h of ["b.example.in:8443", "b.example.in/login", "", "B.EXAMPLE.IN"]) assert.equal(zServerFrame.safeParse({ ...base, host: h }).success, false, h);
});

test("J6: abort_step is a server frame with no payload", () => {
  assert.equal(zServerFrame.safeParse({ t: "abort_step", run_id: "r", seq: 4 }).success, true);
});
