// D-srv-harden: the REAL root launcher, forked for real, starting a REAL Chrome per user under that user's own uid. Needs root
// (to switch uids) and Chrome (CHROME_BIN or /usr/bin/google-chrome): skipped otherwise, or with SMOKE=0.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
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
      const cmd = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
      if (!cmd.some((a) => a.startsWith("--user-data-dir=") && a.endsWith(profile)) || !cmd[0]?.includes("chrome")) continue;
      out.push(Number(/^Uid:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"))![1]));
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


// ── a HOSTILE user uid (real root, real uids, a stand-in "Chrome" that is just a shell script) ─────────────────

async function hostile(): Promise<{ root: string; client: LauncherClient; stop(): void; mk(): Promise<LauncherClient> }> {
  const root = mkdtempSync(join(tmpdir(), "finorch-hostile-"));
  chmodSync(root, 0o755);
  const bin = join(root, "fake-chrome");
  // keeps running, and leaves a DETACHED daemon behind (setsid), like a compromised Chrome
  writeFileSync(bin, "#!/bin/sh\nsetsid sleep 987 </dev/null >/dev/null 2>&1 &\nexec sleep 986\n", { mode: 0o755 });
  const mk = () => LauncherClient.start({ profileRoot: join(root, "profiles"), chromeBin: bin, proxy: "http://127.0.0.1:9", noSandbox: true, devtools: "pipe", sockDir: join(root, "sock"), uidBase: 43000, uidCount: 20, hostUid: 43990, hostGid: 43990 });
  const client = await mk();
  return { root, client, mk, stop: () => client.close() };
}
const alive = (uid: number, cmd: string): boolean =>
  readdirSync("/proc").some((n) => {
    try {
      return /^\d+$/.test(n) && new RegExp(`^Uid:\\s+${uid}\\b`, "m").test(readFileSync(`/proc/${n}/status`, "utf8")) && readFileSync(`/proc/${n}/cmdline`, "utf8").includes(cmd);
    } catch {
      return false;
    }
  });
const until = async (f: () => boolean, ms = 5000) => {
  for (let i = 0; i < ms / 50 && !f(); i++) await new Promise((r) => setTimeout(r, 50));
  return f();
};

// real-hostile-uid
test("launcher (real): a daemon the user's Chrome leaves behind dies with the session; root never walks or deletes in a dir the user controls; a FIFO cannot hang it; a '_' name keeps its uid", { skip, timeout: 120_000 }, async () => {
  const h = await hostile();
  try {
    // 1) a detached daemon of the user's uid does not survive `kill` (it could keep swapping directories for symlinks while root works)
    const a = await h.client.launch("user-a");
    assert.ok(await until(() => alive(a.uid, "987")), "the daemon is running as the user's uid");
    await h.client.kill("user-a");
    assert.ok(await until(() => !alive(a.uid, "987") && !alive(a.uid, "986")), "after kill no process of that uid is left");

    // 2) the user's own dir (made 755 by the user to break the fast path) is fixed at the top only: a file below it is NOT chowned by root
    const dirA = join(h.root, "profiles", profileName("user-a"));
    chmodSync(dirA, 0o755);
    writeFileSync(join(dirA, "root-owned-below"), "x"); // written by root (the test)
    await h.client.launch("user-a");
    assert.equal(lstatSync(dirA).mode & 0o777, 0o700, "the top dir is fixed");
    assert.equal(lstatSync(join(dirA, "root-owned-below")).uid, 0, "nothing below the user's own dir is given away by root");
    await h.client.kill("user-a");

    // 3) downloads: a symlink the user planted is removed as a link; the target outside is untouched; a FIFO does not hang the launcher
    const files = h.client.downloads("user-a");
    await files.prepare();
    const dl = join(h.root, "profiles", "_downloads", profileName("user-a"));
    const outside = join(h.root, "outside");
    mkdirSync(outside, { mode: 0o700 });
    writeFileSync(join(outside, "victim"), "keep");
    symlinkSync(outside, join(dl, "s"));
    assert.equal(as(a.uid, "mkfifo", join(dl, "aaaaaaaa-fifo-0001")).status, 0);
    const t0 = Date.now();
    assert.equal(await files.read("aaaaaaaa-fifo-0001", 100), undefined, "a FIFO is not read");
    assert.ok(Date.now() - t0 < 3000, "and the launcher did not block on it");
    await files.prepare();
    assert.deepEqual(await files.list(), [], "emptied by the user's own uid");
    assert.equal(readFileSync(join(outside, "victim"), "utf8"), "keep", "the symlink target outside is untouched");
    h.client.close();

    // 4) restart: a profile name that starts with '_' keeps its uid, and a new user never gets it
    const c2 = await h.mk();
    try {
      const w = await c2.launch("_weird id");
      assert.ok(profileName("_weird id").startsWith("_"));
      await c2.kill("_weird id");
      c2.close();
      const c3 = await h.mk();
      try {
        const o = await c3.launch("someone-else");
        assert.notEqual(o.uid, w.uid);
        assert.equal((await c3.launch("_weird id")).uid, w.uid);
        await c3.kill("someone-else");
        await c3.kill("_weird id");
      } finally {
        c3.close();
      }
    } finally {
      c2.close();
    }
  } finally {
    h.stop();
  }
});


// real-frozen-child
test("launcher (real): a user who freezes the emptying child (SIGSTOP) cannot freeze the launcher: prepare fails after the timeout and another user's launch and kill still answer; and the child runs as the USER (root-only content is not deleted)", { skip, timeout: 120_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "finorch-freeze-"));
  chmodSync(root, 0o755);
  const bin = join(root, "fake-chrome");
  writeFileSync(bin, "#!/bin/sh\nexec sleep 986\n", { mode: 0o755 });
  const client = await LauncherClient.start({ profileRoot: join(root, "profiles"), chromeBin: bin, proxy: "http://127.0.0.1:9", noSandbox: true, devtools: "pipe", sockDir: join(root, "sock"), uidBase: 44000, uidCount: 20, hostUid: 44990, hostGid: 44990, emptyMs: 1500 });
  try {
    const a = await client.launch("user-a");
    const files = client.downloads("user-a");
    await files.prepare();
    const dl = join(root, "profiles", "_downloads", profileName("user-a"));
    // M7: root puts something the user cannot touch inside; the child runs as the user, so it cannot delete it and prepare FAILS
    mkdirSync(join(dl, "rootdir"), { mode: 0o700 });
    writeFileSync(join(dl, "rootdir", "keep"), "x");
    await assert.rejects(files.prepare());
    assert.ok(existsSync(join(dl, "rootdir", "keep")), "a root-only file is still there: the emptying ran as the user, not as root");
    spawnSync("rm", ["-rf", join(dl, "rootdir")]);
    // the attack: a user process SIGSTOPs the emptying child as soon as it appears
    for (let i = 0; i < 40_000; i++) writeFileSync(join(dl, `f${i}`), ""); // enough to keep the emptying child busy for a while
    chmodSync(join(root), 0o755);
    const hog = spawn(process.execPath, ["-e", `const fs=require("fs");setInterval(()=>{for(const n of fs.readdirSync("/proc")){if(!/^\\d+$/.test(n)||+n===process.pid)continue;try{if(fs.readFileSync("/proc/"+n+"/cmdline","utf8").includes("readdirSync"))process.kill(+n,"SIGSTOP")}catch{}}},5)`], { uid: a.uid, gid: a.uid, stdio: "ignore" });
    try {
      const t0 = Date.now();
      const stuck = files.prepare().catch((e) => e);
      // another user's launch and kill answer while the first is stuck
      const b = await client.launch("user-b");
      await client.kill("user-b");
      assert.ok(b.uid !== a.uid && Date.now() - t0 < 1400, "the launcher stayed responsive for another user while the child was frozen");
      assert.ok((await stuck) instanceof Error, "the frozen emptying is killed (SIGKILL) and reported as failed");
      assert.ok(Date.now() - t0 < 6000);
    } finally {
      hog.kill("SIGKILL");
    }
    await client.kill("user-a");
  } finally {
    client.close();
  }
});
