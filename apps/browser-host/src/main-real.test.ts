// D-srv-harden: the REAL main.ts as root, the way the container runs it: it must end up as an unprivileged uid with no capability,
// next to ONE root child (the launcher), having read a root-only secret file first. Needs root; skipped otherwise.
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const skip = process.env.SMOKE === "0" || process.getuid?.() !== 0;
const status = (pid: number | string): { uid: number; gid: number; capEff: string; groups: string; ppid: number } => {
  const t = readFileSync(`/proc/${pid}/status`, "utf8");
  const g = (k: string) => new RegExp(`^${k}:[ \\t]*(.*)$`, "m").exec(t)![1]!.trim();
  return { uid: Number(g("Uid").split(/\s+/)[0]), gid: Number(g("Gid").split(/\s+/)[0]), capEff: g("CapEff"), groups: g("Groups"), ppid: Number(g("PPid")) };
};

// real-main-drops-root
test("main (real, as root): reads the root-only secret file, binds, forks the launcher, then runs as an unprivileged uid with NO capability", { skip, timeout: 120_000 }, async () => {
  const work = mkdtempSync(join(tmpdir(), "finorch-main-"));
  chmodSync(work, 0o711);
  const dist = join(work, "dist");
  execFileSync("node", [join(import.meta.dirname, "../../extension/build.mjs")], { env: { ...process.env, APP_URL: "http://localhost:4519", EXT_OUT_DIR: dist }, stdio: "ignore" });
  const secretFile = join(work, "secret");
  const SECRET = "main-real-secret-0123456789";
  writeFileSync(secretFile, SECRET, { mode: 0o600 });
  // main-green: THIS host's launcher, by pid. A count of every launcher-main on the machine was shared with the other test
  // files running at the same time (a launcher of theirs alive at the start and gone at the end read as 0 !== 1).
  let launcherPid: string | undefined;
  const isLauncher = (pid: string): boolean => { try { return readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("launcher-main"); } catch { return false; } };
  const { PATH } = process.env;
  const env = { PATH, BROWSER_HOST_SECRET_FILE: secretFile, APP_URL: "http://localhost:4519", EXTENSION_ORIGIN: "chrome-extension://abcdefghijklmnopabcdefghijklmnop", EXT_DIST: dist, PROFILE_ROOT: join(work, "profiles"), HOST_PORT: "4518", HOST_UID: "41990", HOST_GID: "41990", CHROME_UID_BASE: "41000", CHROME_UID_COUNT: "10" };
  const p: ChildProcess = spawn(process.execPath, [...process.execArgv, join(import.meta.dirname, "main.ts")], { env: env as never, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  p.stdout?.on("data", (d) => (log += d));
  p.stderr?.on("data", (d) => (log += d));
  try {
    for (let i = 0; i < 150 && !log.includes("browser-host on"); i++) {
      if (p.exitCode !== null) assert.fail(`main exited: ${log.slice(0, 500)}`);
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.match(log, /as uid 41990/);
    assert.ok(!log.includes(SECRET), "the secret is never logged");
    const me = status(p.pid!);
    assert.equal(me.uid, 41990, "the host is not root");
    assert.equal(me.gid, 41990);
    assert.match(me.capEff, /^0+$/, "and holds no capability");
    assert.equal(me.groups, "", "no supplementary group of root's");
    // the one root child: the launcher
    const kids = readdirSync("/proc").filter((n) => /^\d+$/.test(n)).filter((n) => { try { return status(n).ppid === p.pid; } catch { return false; } });
    const cmd = (k: string) => readFileSync(`/proc/${k}/cmdline`, "utf8").replace(/\0/g, " ");
    // tsx (the test runner's loader, absent in production) starts its own esbuild service as a root child of the host: not the host's doing
    const rootKids = kids.filter((k) => status(k).uid === 0 && !/@esbuild\/[^ ]*\/bin\/esbuild|node_modules\/@esbuild\//.test(cmd(k)));
    assert.equal(rootKids.length, 1, `exactly one root child, the launcher (got ${rootKids.map((k) => cmd(k).slice(0, 100))})`);
    assert.match(cmd(rootKids[0]!), /launcher-main/, "and it is the launcher");
    launcherPid = rootKids[0]!;
    assert.match(readFileSync(`/proc/${rootKids[0]}/status`, "utf8"), /^Umask:\s+0?077$/m, "the launcher creates nothing open to others, even for an instant");
    // the host answers; a wrong secret is refused (the secret it read as root before the drop is the one it checks)
    const h = await fetch("http://127.0.0.1:4518/health");
    assert.equal(h.status, 200);
    assert.equal((await fetch("http://127.0.0.1:4518/sessions/end", { method: "POST", headers: { "x-host-secret": "x".repeat(26) }, body: "{}" })).status, 401);
    assert.equal((await fetch("http://127.0.0.1:4518/sessions/end", { method: "POST", headers: { "x-host-secret": SECRET }, body: "{}" })).status, 400, "the right secret passes the check (empty body then fails validation)");
    // after the drop the host uid cannot read the secret file or the profile root's users
    assert.notEqual(spawnSync("cat", [secretFile], { uid: 41990, gid: 41990 }).status, 0);
    assert.ok(existsSync(join(work, "profiles")));
  } finally {
    p.kill("SIGTERM");
    await new Promise((r) => (p.exitCode !== null ? r(0) : p.once("exit", r)));
  }
  // the launcher goes with the host: no launcher-main process is left (an orphan would be re-parented to init, so look by command line)
  // (re-parented to init, an orphan keeps its pid and command line: looking the pid up finds it)
  assert.ok(launcherPid, "the launcher was seen");
  for (let i = 0; i < 50 && isLauncher(launcherPid); i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(isLauncher(launcherPid), false, "no launcher outlives the host");
});
