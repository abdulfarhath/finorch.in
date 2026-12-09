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

// hardened-deploy
test("deploy config: the host drops to an unprivileged user, Chrome gets one uid per user, the app code is root's, EFS does not force one uid", () => {
  const docker = read("apps/browser-host/Dockerfile");
  assert.match(docker, /HOST_UID=1000 HOST_GID=1000/);
  assert.match(docker, /CHROME_UID_BASE=20000 CHROME_UID_COUNT=10000/);
  assert.doesNotMatch(docker, /CHROME_UID=1001|groupadd|useradd/, "no single shared chrome user");
  assert.doesNotMatch(docker, /--chown=node/, "/app belongs to root, not to the user the host becomes");
  assert.doesNotMatch(docker, /^USER /m, "the container starts as root: main.ts drops, the launcher stays");
  assert.match(read("docker-compose.yml"), /HOST_UID: "1000"/);
  const cdk = read("infra/src/browser-host-stack.ts");
  assert.doesNotMatch(cdk, /posixUser/, "an access point that forces one uid would give every user the same uid");
  assert.match(cdk, /grantRootAccess/);
  assert.match(cdk, /HOST_UID: "1000"/);
  assert.doesNotMatch(cdk, /CHROME_UID\b(?!_)/, "the single chrome uid is gone");
  assert.doesNotMatch(read("apps/browser-host/src/chrome-launch.ts").split("export interface LaunchOptions")[0]!, /^\s*import .*from "\.\/launcher/m);
  // main.ts: bind and proxy first (as root), fork the launcher, and ONLY THEN drop root
  const main = read("apps/browser-host/src/main.ts");
  const at = (s: string) => main.indexOf(s);
  assert.ok(at("takeSecret()") < at("server.listen") && at("server.listen") < at("host.egressProxy()") && at("host.egressProxy()") < at("LauncherClient.start") && at("LauncherClient.start") < at("dropPrivileges(hostUid"), "secret, bind, proxy, launcher, then drop");
  assert.ok(at("startSweeper") > at("dropPrivileges(hostUid"), "no user work before the drop");
  // the capability list the launcher needs is the whole list in both places (the host holds none after the drop)
  const caps = read("docker-compose.yml");
  assert.doesNotMatch(caps, /FOWNER|NET_ADMIN|SYS_PTRACE/);
});
