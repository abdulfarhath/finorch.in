/**
 * Feature #12: no SSRF through a password-manager server address. checkPmServer runs before every manager call
 * (connect, test, login lookup): the owner's server must be a public https name unless local use is switched on (dev).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { checkPmServer, pmAllowLocal } from "./source";
import { PmError } from "./types";

const lookupTo = (address: string) => async () => [{ address }];
const why = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e) { return e instanceof PmError ? e.why : `other: ${String(e)}`; } };

test("pm server: a public https name passes", async () => {
  assert.equal(await why(checkPmServer("https://connect.example.com", { lookup: lookupTo("93.184.216.34") })), "ok");
});

test("pm server: private, link-local and local addresses are refused (no SSRF)", async () => {
  delete process.env.FINORCH_PM_ALLOW_LOCAL;
  assert.equal(pmAllowLocal(), false);
  for (const ip of ["169.254.169.254", "10.0.0.5", "127.0.0.1", "192.168.1.2", "::1", "fd00::1"]) {
    assert.equal(await why(checkPmServer("https://pm.example.com", { lookup: lookupTo(ip) })), "bad_input", ip);
  }
  for (const u of ["http://localhost:8087", "https://169.254.169.254/", "http://pm.example.com", "https://2130706433/", "https://pm.internal", undefined]) {
    assert.equal(await why(checkPmServer(u, { lookup: lookupTo("93.184.216.34") })), "bad_input", String(u));
  }
  assert.equal(await why(checkPmServer("https://nowhere.example.com", { lookup: async () => { throw new Error("ENOTFOUND"); } })), "unreachable");
});

test("pm server: localhost only with the dev switch, never in production", async () => {
  process.env.FINORCH_PM_ALLOW_LOCAL = "1";
  try {
    assert.equal(await why(checkPmServer("http://localhost:8087")), "ok");
    const env = process.env as Record<string, string | undefined>;
    const was = env.NODE_ENV;
    env.NODE_ENV = "production";
    try {
      assert.equal(await why(checkPmServer("http://localhost:8087")), "bad_input");
    } finally {
      env.NODE_ENV = was;
    }
  } finally {
    delete process.env.FINORCH_PM_ALLOW_LOCAL;
  }
});

test("pm privacy guard (review 3, D-stop): the site password is read for a manager login only at the login gate (training, and the replay's code login)", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const { join } = await import("node:path");
  const root = join(import.meta.dirname, "..", "..");
  const files: string[] = [];
  const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.tsx?$/.test(e.name) && !/\.test\.ts$|\.bench\.ts$/.test(e.name)) files.push(p); } };
  walk(root);
  const calling = (re: RegExp) => files.filter((f) => re.test(readFileSync(f, "utf8"))).map((f) => f.slice(root.length + 1)).sort();
  assert.deepEqual(calling(/\bloginPassword\(/), ["lib/engine/loop.ts", "lib/engine/training.ts", "lib/pwmgr/source.ts"]);
  assert.deepEqual(calling(/\.readPassword\(/), ["lib/pwmgr/source.ts"]);
});
