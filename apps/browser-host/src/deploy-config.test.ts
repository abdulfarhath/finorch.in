import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), "utf8");

// no-chrome-json
test("deploy config: no custom seccomp profile; compose gives Chrome's sandbox SYS_ADMIN with Docker's default profile and keeps the hardening", () => {
  assert.equal(existsSync(new URL("apps/browser-host/chrome.json", root)), false, "chrome.json is gone");
  const compose = read("docker-compose.yml");
  assert.doesNotMatch(compose, /seccomp\s*=/, "no seccomp= profile path");
  assert.doesNotMatch(compose, /chrome\.json/);
  const svc = compose.slice(compose.indexOf("browser-host:\n"));
  assert.match(svc, /^\s+- "no-new-privileges:true"/m, "no-new-privileges kept");
  const caps = svc.slice(svc.indexOf("cap_add:"), svc.indexOf("mem_limit")).split("\n").map((l) => l.trim()).filter((l) => l.startsWith("- ")).map((l) => l.slice(2));
  assert.deepEqual(caps.sort(), ["CHOWN", "DAC_OVERRIDE", "KILL", "SETGID", "SETUID", "SYS_ADMIN"]);
  assert.match(svc, /cap_drop:\n\s+- ALL/);
  for (const f of ["THIRD_PARTY_NOTICES.md", "apps/browser-host/Dockerfile", "infra/src/browser-host-stack.ts"]) assert.doesNotMatch(read(f), /chrome\.json|jfrazelle/, f);
});
