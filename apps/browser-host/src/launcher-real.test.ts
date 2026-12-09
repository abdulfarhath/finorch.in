// D-srv-harden: the REAL root launcher, forked for real, starting a REAL Chrome per user under that user's own uid. Needs root
// (to switch uids) and Chrome (CHROME_BIN or /usr/bin/google-chrome): skipped otherwise, or with SMOKE=0.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync as rf, readdirSync } from "node:fs";
import { chmodSync, existsSync, lstatSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Cdp } from "./cdp.ts";
import { profileName } from "./chrome-launch.ts";
import { LauncherClient } from "./launcher-client.ts";

const CHROME = process.env.CHROME_BIN ?? "/usr/bin/google-chrome";
const skip = process.env.SMOKE === "0" || !existsSync(CHROME) || process.getuid?.() !== 0;
const as = (uid: number, cmd: string, ...args: string[]) => spawnSync(cmd, args, { uid, gid: uid, encoding: "utf8" });

/** The real uid of every process whose command line holds this profile's --user-data-dir (main, zygote, renderers, ...). */
function chromeUids(profile: string): number[] {
  const out: number[] = [];
  for (const pid of readdirSync("/proc").filter((n) => /^\d+$/.test(n))) {
    try {
      const cmd = rf(`/proc/${pid}/cmdline`, "utf8").split("\0");
      if (!cmd.some((a) => a.startsWith("--user-data-dir=") && a.endsWith(profile)) || !cmd[0]?.includes("chrome")) continue;
      out.push(Number(/^Uid:\s+(\d+)/m.exec(rf(`/proc/${pid}/status`, "utf8"))![1]));
    } catch {
      /* a process that just exited */
    }
  }
  return out;
}

/** uids of every LISTEN socket in the container's table. */
const listeningUids = (): number[] => readFileSync("/proc/net/tcp", "utf8").split("\n").slice(1).map((l) => l.trim().split(/\s+/)).filter((f) => f[3] === "0A").map((f) => Number(f[7]));

// real-per-user-uid
test("launcher (real): two users get two uids; A cannot read B's profile, cookies file or DevToolsActivePort; the host uid reads neither; downloads go through the launcher", { skip, timeout: 120_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "finorch-real-"));
  chmodSync(root, 0o711);
  const client = await LauncherClient.start({ profileRoot: join(root, "profiles"), chromeBin: CHROME, proxy: "http://127.0.0.1:9", noSandbox: true, devtools: "pipe", sockDir: join(root, "sock"), uidBase: 41000, uidCount: 10, hostUid: 41990, hostGid: 41990 });
  const cdps: Cdp[] = [];
  try {
    const a = await client.launch("user-a");
    const b = await client.launch("user-b");
    assert.notEqual(a.uid, b.uid);
    assert.ok(a.uid >= 41000 && b.uid >= 41000 && a.uid < 41010 && b.uid < 41010, "inside the range");
    const dirA = join(root, "profiles", profileName("user-a"));
    const dirB = join(root, "profiles", profileName("user-b"));
    assert.equal(lstatSync(dirA).uid, a.uid);
    assert.equal(lstatSync(dirB).uid, b.uid);
    assert.equal(lstatSync(dirB).mode & 0o777, 0o700);
    assert.ok(!existsSync(join(dirB, "DevToolsActivePort")), "pipe mode: no DevToolsActivePort file and no port at all");
    assert.deepEqual(listeningUids().filter((u) => u >= 41000 && u < 41010), [], "no Chrome of any user listens on a TCP port: nothing for another user's Chrome to connect to");
    // A (and the host's uid) cannot list B's dir, read its DevToolsActivePort, or create files in it
    for (const uid of [a.uid, 41990]) {
      assert.notEqual(as(uid, "ls", dirB).status, 0, `uid ${uid} lists B's profile`);
      assert.notEqual(as(uid, "cat", join(dirB, "DevToolsActivePort")).status, 0, `uid ${uid} reads B's DevToolsActivePort`);
      assert.notEqual(as(uid, "touch", join(dirB, "x")).status, 0);
    }
    assert.equal(as(a.uid, "ls", dirA).status, 0, "A reads A's own");
    // the Chrome of each user really runs as that uid
    for (const [e, u] of [[a, a.uid], [b, b.uid]] as const) {
      assert.ok(e.sock, "a socket");
      // only the host's uid can connect to it: a user's own Chrome uid and the other user's cannot
      for (const other of [a.uid, b.uid]) assert.notEqual(spawnSync(process.execPath, ["-e", `require("net").connect(${JSON.stringify(e.sock)}).on("connect",()=>process.exit(0)).on("error",()=>process.exit(1))`], { uid: other, gid: other }).status, 0, `uid ${other} must not connect to the host's socket`);
      const c = await Cdp.connectPipe(e.sock!);
      cdps.push(c);
      const v = (await c.send("Browser.getVersion")) as { product: string };
      assert.match(v.product, /Chrome/);
      const own = chromeUids(profileName(u === a.uid ? "user-a" : "user-b"));
      assert.ok(own.length >= 1 && own.every((x) => x === u), `every process of that Chrome (${own.length}) has the user's uid, got ${own}`);
    }
    // downloads: the dir is the user's; a file Chrome (as that uid) writes is read back by the launcher, never by the host uid
    const files = client.downloads("user-a");
    await files.prepare();
    const dl = join(root, "profiles", "_downloads", profileName("user-a"));
    assert.equal(lstatSync(dl).uid, a.uid);
    assert.equal(as(a.uid, "sh", "-c", `printf hello > ${dl}/aaaaaaaa-1111-2222`).status, 0);
    assert.notEqual(as(41990, "cat", `${dl}/aaaaaaaa-1111-2222`).status, 0, "the host uid cannot read it");
    assert.equal((await files.read("aaaaaaaa-1111-2222", 100))?.toString(), "hello");
    assert.deepEqual(await files.list(), ["aaaaaaaa-1111-2222"]);
    await files.wipe("aaaaaaaa-1111-2222");
    assert.deepEqual(await files.list(), []);
    // a relaunch keeps the uid (the profile dir's owner is the record)
    assert.equal((await client.launch("user-a")).uid, a.uid);
  } finally {
    for (const c of cdps) c.close();
    await client.kill("user-a");
    await client.kill("user-b");
    client.close();
  }
  assert.ok(readFileSync("/proc/self/status", "utf8").includes("Uid:\t0"), "the test itself stayed root");
});
