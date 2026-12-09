import assert from "node:assert/strict";
import { chmodSync, chownSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkDevtoolsOwner, tcpListeners } from "./devtools-owner.ts";
import { Launcher, type LauncherConfig } from "./launcher.ts";
import { profileName } from "./chrome-launch.ts";
import { dropPrivileges, type PrivOps } from "./privs.ts";
import { UidAllocator, checkRange } from "./uid-alloc.ts";

// ── uid allocation ───────────────────────────────────────────────────────────────────────────────────────────

// uid-per-user
test("uid-alloc: one stable uid per user, never shared, none left over the range, the host's own uid kept out", () => {
  const a = new UidAllocator({ base: 20000, count: 3 });
  const u1 = a.uidFor("u1");
  const u2 = a.uidFor("u2");
  assert.notEqual(u1, u2, "two users never share a uid");
  assert.equal(a.uidFor("u1"), u1, "the same user always gets the same uid");
  a.uidFor("u3");
  assert.throws(() => a.uidFor("u4"), /no free/);
  assert.equal(a.uidFor("u1"), u1, "a full range still serves known users");
  // after a restart the map is rebuilt from the dir owners: a claimed uid is not given to anyone else
  const b = new UidAllocator({ base: 20000, count: 3 });
  assert.equal(b.claim("old", 20000), true);
  assert.equal(b.claim("other", 20000), false, "a uid held by another profile cannot be claimed");
  assert.equal(b.claim("legacy", 1001), false, "an owner outside the range (the old shared chrome uid) is not claimed");
  assert.notEqual(b.uidFor("new"), 20000);
  assert.throws(() => checkRange({ base: 20000, count: 100 }, [20050]), /host's own/);
  assert.throws(() => checkRange({ base: 0, count: 5 }), /uid range/);
  assert.throws(() => checkRange({ base: 60000, count: 6000 }), /uid range/);
});

// ── who owns the DevTools socket ─────────────────────────────────────────────────────────────────────────────

const TCP = `  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 0100007F:2328 00000000:0000 0A 00000000:00000000 00:00000000 00000000 20001        0 111 1 0000000000000000 100 0 0 10 0
   1: 0100007F:2329 00000000:0000 0A 00000000:00000000 00:00000000 00000000 20002        0 112 1 0000000000000000 100 0 0 10 0
   2: 00000000:232A 00000000:0000 0A 00000000:00000000 00:00000000 00000000 20001        0 113 1 0000000000000000 100 0 0 10 0
   3: 0100007F:232B 0100007F:9999 01 00000000:00000000 00:00000000 00000000 20001        0 114 1 0000000000000000 100 0 0 10 0
   4: 0100007F:232C 00000000:0000 0A 00000000:00000000 00:00000000 00000000 20001        0 115 1 0000000000000000 100 0 0 10 0
   5: 0200007F:232C 00000000:0000 0A 00000000:00000000 00:00000000 00000000 20002        0 116 1 0000000000000000 100 0 0 10 0
`;

// devtools-owner
test("devtools owner: the port must be a LISTEN on 127.0.0.1 owned by the expected uid, and nothing else may share it", () => {
  assert.deepEqual(tcpListeners(TCP).map((l) => [l.ip, l.port, l.uid]), [["127.0.0.1", 9000, 20001], ["127.0.0.1", 9001, 20002], ["0.0.0.0", 9002, 20001], ["127.0.0.1", 9004, 20001], ["127.0.0.2", 9004, 20002]], "established sockets are not listeners");
  const read = () => TCP;
  checkDevtoolsOwner(9000, 20001, read);
  checkDevtoolsOwner(9001, 20002, read);
  assert.throws(() => checkDevtoolsOwner(9001, 20001, read), /another uid/, "a file that names the OTHER user's port is caught");
  assert.throws(() => checkDevtoolsOwner(9002, 20001, read), /127\.0\.0\.1/, "bound to all addresses");
  assert.throws(() => checkDevtoolsOwner(9003, 20001, read), /single listener/, "an established socket, not a listener");
  assert.throws(() => checkDevtoolsOwner(9004, 20001, read), /single listener/, "two listeners on one port");
  assert.throws(() => checkDevtoolsOwner(1, 20001, read), /single listener/, "nothing listens");
});

// devtools-owner-real
test("devtools owner: reads the real kernel table (a socket of this process is owned by this uid)", async () => {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const port = (s.address() as { port: number }).port;
  try {
    checkDevtoolsOwner(port, process.getuid!());
    assert.throws(() => checkDevtoolsOwner(port, process.getuid! () + 1), /another uid/);
  } finally {
    s.close();
  }
});

// ── dropping root ────────────────────────────────────────────────────────────────────────────────────────────

function privOps(o: { reversible?: boolean; sticky?: boolean } = {}): { ops: PrivOps; log: string[] } {
  const log: string[] = [];
  const st = { uid: 0, gid: 0 };
  return {
    log,
    ops: {
      getuid: () => st.uid,
      geteuid: () => st.uid,
      getgid: () => st.gid,
      setgroups: (g) => void log.push(`groups:${g.length}`),
      setgid: (g) => void (log.push(`gid:${g}`), (st.gid = g)),
      setuid: (u) => {
        log.push(`uid:${u}`);
        if (u === 0 && !o.reversible) throw Object.assign(new Error("EPERM"), { code: "EPERM" });
        if (!(o.sticky && u !== 0)) st.uid = u;
      },
    },
  };
}

// drop-privileges
test("privs: groups, then gid, then uid; proves it cannot go back; refuses root and a drop that did not take", () => {
  const a = privOps();
  dropPrivileges(1000, 1000, a.ops);
  assert.deepEqual(a.log, ["groups:0", "gid:1000", "uid:1000", "uid:0"], "supplementary groups first, uid LAST, then the way back is tried and refused");
  assert.throws(() => dropPrivileges(1000, 1000, privOps({ reversible: true }).ops), /reversible/);
  assert.throws(() => dropPrivileges(1000, 1000, privOps({ sticky: true }).ops), /did not take effect/);
  assert.throws(() => dropPrivileges(0, 1000, privOps().ops), /above 0/);
  assert.throws(() => dropPrivileges(1000, 0, privOps().ops), /above 0/);
});

// ── the launcher ─────────────────────────────────────────────────────────────────────────────────────────────

const cfgFor = (root: string, o: Partial<LauncherConfig> = {}): LauncherConfig => ({ profileRoot: root, chromeBin: "/bin/chrome", devtools: "port", proxy: "http://127.0.0.1:4999", noSandbox: false, uidBase: 20000, uidCount: 100, hostUid: 1000, hostGid: 1000, ...o });
interface Spawned {
  bin: string;
  args: string[];
  o: { uid?: number; gid?: number; env: NodeJS.ProcessEnv; cwd?: string };
}
const fileUid = () => process.getuid!(); // the test cannot chown: files it writes belong to its own uid, which stands for "the user's Chrome"
/** A fake Chrome. By default it writes its DevToolsActivePort like the real one, on a fresh port that "belongs" to the uid it was started as. */
function rig(o: { onSpawn?: (dir: string, port: number) => void; tcp?: (table: { port: number; uid: number }[]) => string } = {}) {
  const root = mkdtempSync(join(tmpdir(), "finorch-launcher-"));
  chmodSync(root, 0o755);
  const spawned: Spawned[] = [];
  const chowned: [string, number, number][] = [];
  const table: { port: number; uid: number }[] = [];
  let n = 9000;
  const procs: { kills: string[] }[] = [];
  const sp = ((bin: string, args: string[], so: Spawned["o"]) => {
    const dir = args.find((a) => a.startsWith("--user-data-dir="))!.slice(16);
    spawned.push({ bin, args, o: so });
    const port = n++;
    table.push({ port, uid: so.uid! });
    if (o.onSpawn) o.onSpawn(dir, port);
    else writeFileSync(join(dir, "DevToolsActivePort"), `${port}\n/devtools/browser/abcdef12-aaaa-bbbb\n`);
    const handlers: Record<string, () => void> = {};
    const p = { exitCode: null as number | null, kills: [] as string[], kill(sig: string) { p.kills.push(sig); p.exitCode = 0; handlers.exit?.(); return true; }, once(e: string, h: () => void) { handlers[e] = h; return p; } };
    procs.push(p);
    return p;
  }) as never;
  const line = (t: { port: number; uid: number }, i: number) => `   ${i}: 0100007F:${t.port.toString(16).toUpperCase().padStart(4, "0")} 00000000:0000 0A 00000000:00000000 00:00000000 00000000 ${t.uid}        0 1 1 0000000000000000 100 0 0 10 0`;
  const readTcp = () => o.tcp?.(table) ?? `  sl  local_address ...\n${table.map(line).join("\n")}\n`;
  const emptied: [string, number][] = [];
  const killed: number[] = [];
  const launcher = new Launcher(cfgFor(root), { spawn: sp, chown: (p, u, g) => void chowned.push([p, u, g]), readTcp, polls: 3, killGraceMs: 10, fileUid, emptyDir: async (d, u) => (emptied.push([d, u]), true), killUid: (u) => void killed.push(u) });
  return { root, spawned, chowned, launcher, table, procs, emptied, killed };
}

// launcher-per-user-uid
test("launcher: each user's Chrome runs under that user's OWN uid, in a dir of its own, with fixed args, env and the fixed proxy URL", async () => {
  const r = rig();
  const a = await r.launcher.handle({ id: 1, t: "launch", userId: "user-a" });
  const b = await r.launcher.handle({ id: 2, t: "launch", userId: "user-b" });
  assert.ok(a.ok && b.ok);
  assert.notEqual(a.uid, b.uid, "two users, two uids");
  assert.equal(r.spawned[0]!.o.uid, a.uid);
  assert.equal(r.spawned[0]!.o.gid, a.uid, "gid = uid: no shared group either");
  assert.equal(r.spawned[1]!.o.uid, b.uid);
  const dirA = join(r.root, profileName("user-a"));
  assert.equal(lstatSync(dirA).mode & 0o777, 0o700);
  assert.deepEqual(r.chowned.filter(([p]) => p === dirA).at(-1), [dirA, a.uid, a.uid], "A's dir ends up owned by A's uid");
  const s = r.spawned[0]!;
  assert.ok(s.args.includes("--proxy-server=http://127.0.0.1:4999"), "the proxy URL is the configured one");
  assert.ok(!s.args.includes("--no-sandbox"), "the sandbox flag comes from the launcher's own config");
  assert.deepEqual(Object.keys(s.o.env).sort(), ["HOME", "PATH", "TMPDIR"]);
  assert.equal(s.o.env.TMPDIR, dirA, "temp files go into the user's private dir, not a shared /tmp");
  assert.equal(s.o.cwd, dirA);
  assert.equal(a.ok && a.port, 9000);
  assert.equal(a.ok && a.path, "/devtools/browser/abcdef12-aaaa-bbbb");
  // the same user again gets the same uid, and the old Chrome is stopped first
  const again = await r.launcher.handle({ id: 3, t: "launch", userId: "user-a" });
  assert.ok(again.ok && again.uid === a.uid);
});

// launcher-input
test("launcher: it takes a user id and nothing else: no flag, path, env, proxy or extra field gets through", async () => {
  const r = rig();
  for (const bad of [
    { id: 1, t: "launch", userId: "u", args: ["--no-sandbox"] },
    { id: 1, t: "launch", userId: "u", proxy: "http://evil:1" },
    { id: 1, t: "launch", userId: "" },
    { id: 1, t: "launch", userId: "x".repeat(101) },
    { id: 1, t: "launch" },
    { id: 1, t: "run", userId: "u" },
    { id: "1", t: "launch", userId: "u" },
    null,
    "launch",
  ]) {
    const a = await r.launcher.handle(bad);
    assert.equal(a.ok, false, JSON.stringify(bad));
  }
  assert.equal(r.spawned.length, 0, "nothing was started");
  // a path-like user id is cleaned to a safe dir name (and never leaves the profile root)
  const ok = await r.launcher.handle({ id: 2, t: "launch", userId: "../../etc/x" });
  assert.ok(ok.ok);
  assert.ok(r.spawned[0]!.args.some((a) => a.startsWith(`--user-data-dir=${r.root}/`) && !a.includes("..")));
  assert.deepEqual(readdirSync(r.root).every((n) => !n.includes("/")), true);
});

// launcher-devtools-trust
test("launcher: a DevToolsActivePort that names ANOTHER user's port, a symlink, or a bad path is refused, and that Chrome is stopped", async () => {
  // (1) A's Chrome writes the port of B's Chrome (which belongs to B's uid) into its own file
  const lie = rig({ onSpawn: (dir) => writeFileSync(join(dir, "DevToolsActivePort"), "9000\n/devtools/browser/abcdef12-aaaa-bbbb\n"), tcp: () => `h\n0: 0100007F:2328 00000000:0000 0A 0:0 0:0 0 20000 0 1\n` });
  assert.equal((await lie.launcher.handle({ id: 2, t: "launch", userId: "user-a" })).ok, true, "sanity: when the socket IS A's own (uid 20000), the same file is accepted");
  const lie2 = rig({ onSpawn: (dir) => writeFileSync(join(dir, "DevToolsActivePort"), "9000\n/devtools/browser/abcdef12-aaaa-bbbb\n"), tcp: () => `h\n0: 0100007F:2328 00000000:0000 0A 0:0 0:0 0 20001 0 1\n` });
  const bad = await lie2.launcher.handle({ id: 3, t: "launch", userId: "user-a" });
  assert.equal(bad.ok, false, "the socket on that port belongs to uid 20001, not A's 20000");
  assert.deepEqual(lie2.procs[0]!.kills[0], "SIGTERM", "that Chrome is stopped");
  // (2) a symlink in place of the file: root would read whatever it points at
  const link = rig({ onSpawn: (dir) => (writeFileSync(join(dir, "real"), "9000\n/devtools/browser/abcdef12-aaaa-bbbb\n"), symlinkSync(join(dir, "real"), join(dir, "DevToolsActivePort"))), tcp: () => `h\n0: 0100007F:2328 00000000:0000 0A 0:0 0:0 0 20000 0 1\n` });
  assert.equal((await link.launcher.handle({ id: 4, t: "launch", userId: "u" })).ok, false, "symlink");
  // (3) a path that is not a browser endpoint (a page endpoint, a traversal), and a port below 1024
  for (const content of ["9000\n/json/list\n", "9000\n/devtools/browser/../../x\n", "80\n/devtools/browser/abcdef12-aaaa\n", "9000 \n/devtools/browser/abcdef12-aaaa\n"]) {
    const q = rig({ onSpawn: (dir) => writeFileSync(join(dir, "DevToolsActivePort"), content), tcp: () => `h\n0: 0100007F:2328 00000000:0000 0A 0:0 0:0 0 20000 0 1\n` });
    assert.equal((await q.launcher.handle({ id: 5, t: "launch", userId: "u" })).ok, false, JSON.stringify(content));
  }
});

// launcher-profile-dir
test("launcher: a profile path that is a symlink or a file is refused; a legacy dir of another owner is given to the user, content and all", async () => {
  const r = rig();
  const outside = mkdtempSync(join(tmpdir(), "finorch-outside-"));
  symlinkSync(outside, join(r.root, profileName("evil")));
  assert.equal((await r.launcher.handle({ id: 1, t: "launch", userId: "evil" })).ok, false, "a symlink in place of the profile dir");
  assert.equal(r.spawned.length, 0);
  assert.equal(readdirSync(outside).length, 0, "nothing was written through the link");
  // legacy: a dir with a nested file, mode 755
  const dir = join(r.root, profileName("old"));
  mkdirSync(join(dir, "Default"), { recursive: true });
  writeFileSync(join(dir, "Default", "Cookies"), "x");
  chmodSync(dir, 0o755);
  const a = await r.launcher.handle({ id: 2, t: "launch", userId: "old" });
  assert.ok(a.ok);
  const owned = r.chowned.filter((c) => c[1] === a.uid).map((c) => c[0]);
  assert.ok(owned.includes(dir) && owned.includes(join(dir, "Default")) && owned.includes(join(dir, "Default", "Cookies")), "the whole tree goes to the user's uid");
  assert.deepEqual(r.chowned.find(([p]) => p === dir), [dir, 0, 0], "first to root (no CAP_FOWNER for the chmod)");
  assert.equal(lstatSync(dir).mode & 0o777, 0o700);
});

// launcher-restart-keeps-uid
test("launcher: after a restart a user keeps the uid that owns the profile dir; a new user never gets it", async () => {
  const r = rig();
  const dir = join(r.root, profileName("kept"));
  mkdirSync(dir, { mode: 0o700 });
  const st = lstatSync(dir);
  // the dir is owned by this process's uid: pretend the range starts right there
  let base = st.uid >= 1000 ? st.uid : undefined;
  if (base === undefined) {
    chownSync(dir, 30001, 30001); // root-run suite: make the dir belong to an in-range uid, so the claim is really tested
    base = 30001;
  }
  const l = new Launcher(cfgFor(r.root, { uidBase: base, uidCount: 50, hostUid: 1, hostGid: 1 }), { fileUid, spawn: ((_b: string, args: string[]) => (writeFileSync(join(args.find((a) => a.startsWith("--user-data-dir="))!.slice(16), "DevToolsActivePort"), "9100\n/devtools/browser/abcdef12-aaaa-bbbb\n"), { exitCode: null, kill() { return true; }, once() { return this; } })) as never, chown: () => undefined, readTcp: () => `h\n0: 0100007F:238C 00000000:0000 0A 0:0 0:0 0 ${base} 0 1`, polls: 2 });
  const a = await l.handle({ id: 1, t: "launch", userId: "kept" });
  assert.ok(a.ok && a.uid === base, "same uid as the dir's owner");
  assert.notEqual(l.alloc.uidFor("someone-else"), base);
});

// launcher-downloads
test("launcher downloads: a dir of the user's uid; read refuses symlinks, other owners, bad names and big files; wipe stays inside", async () => {
  const r = rig();
  const dir = join(r.root, "_downloads", profileName("u"));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "left-by-an-earlier-session"), "x");
  assert.ok((await r.launcher.handle({ id: 1, t: "dl-prepare", userId: "u" })).ok);
  const uid = r.launcher.alloc.uidFor(profileName("u"));
  assert.deepEqual(r.emptied, [[dir, uid]], "the contents are removed by a child running as the USER's uid");
  assert.ok(readdirSync(dir).includes("left-by-an-earlier-session"), "root itself deletes nothing in a dir the user's Chrome controls (symlink swaps)");
  assert.equal(lstatSync(dir).mode & 0o777, 0o700);
  assert.deepEqual(r.chowned.at(-1), [dir, uid, uid]);
  const guid = "aaaaaaaa-1111-2222-3333-444444444444";
  writeFileSync(join(dir, guid), "hello");
  const bytes = async (l: Launcher, g: string, max: number) => ((await l.handle({ id: 2, t: "dl-read", userId: "u", guid: g, max })) as { bytes?: Buffer }).bytes?.toString();
  assert.equal(await bytes(r.launcher, guid, 100), "hello");
  assert.equal(await bytes(r.launcher, guid, 3), undefined, "over the size cap");
  // the file belongs to another uid than the user's (a Chrome of another user planted it): refused
  const other = new Launcher(cfgFor(r.root), { chown: () => undefined, fileUid: () => 424242 });
  assert.equal(await bytes(other, guid, 100), undefined, "not owned by the user's uid");
  symlinkSync("/etc/hostname", join(dir, "bbbbbbbb-1111"));
  assert.equal(await bytes(r.launcher, "bbbbbbbb-1111", 100), undefined, "a symlink is not followed");
  assert.equal(await bytes(r.launcher, "../../etc/passwd", 100), undefined, "a path is not a guid");
  const listed = (await r.launcher.handle({ id: 7, t: "dl-list", userId: "u" })) as { names: string[] };
  assert.deepEqual([...listed.names].sort(), readdirSync(dir).sort());
  await r.launcher.handle({ id: 8, t: "dl-wipe", userId: "u", guid });
  assert.ok(!readdirSync(dir).includes(guid));
  writeFileSync(join(r.root, "keep"), "x");
  await r.launcher.handle({ id: 9, t: "dl-wipe", userId: "u", guid: "../../keep" });
  assert.ok(readdirSync(r.root).includes("keep"), "wipe never leaves the user's download dir");
});

// launcher-kill
test("launcher: kill stops that user's Chrome only", async () => {
  const r = rig();
  await r.launcher.handle({ id: 1, t: "launch", userId: "a" });
  await r.launcher.handle({ id: 2, t: "launch", userId: "b" });
  const procs = (r.launcher as unknown as { procs: Map<string, { proc: { kills: string[] } }> }).procs;
  const [pa, pb] = [procs.get(profileName("a"))!.proc, procs.get(profileName("b"))!.proc];
  await r.launcher.handle({ id: 3, t: "kill", userId: "a" });
  assert.deepEqual(pa.kills, ["SIGTERM"]);
  assert.deepEqual(pb.kills, []);
});

// host-uses-launcher
test("host: with a launcher, the host never starts Chrome itself; it connects to the port the launcher returns, hands the launcher's file access to the downloads, and asks it to kill on close", async () => {
  const { WebSocketServer } = await import("ws");
  const { BrowserHost } = await import("./host.ts");
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise((r) => wss.on("listening", r));
  wss.on("connection", (ws) => ws.on("message", (d) => ws.send(JSON.stringify({ id: (JSON.parse(String(d)) as { id: number }).id, result: { targetInfos: [] } }))));
  const port = (wss.address() as { port: number }).port;
  const log: string[] = [];
  const host = new BrowserHost({
    profileRoot: "/nonexistent",
    dist: { extId: "a".repeat(32), version: "1", background: "", content: "", hook: "" },
    appOrigin: "http://localhost",
    extOrigin: `chrome-extension://${"a".repeat(32)}`,
    secret: "s".repeat(20),
    launch: (() => assert.fail("the in-process launcher must not be used")) as never,
    launcher: { launch: async (u) => (log.push(`launch:${u}`), { port, path: "/x", uid: 20000 }), kill: async (u) => void log.push(`kill:${u}`), downloads: (u) => ({ prepare: async () => void log.push(`prepare:${u}`), read: async () => undefined, wipe: async () => undefined, list: async () => [] }) },
  });
  try {
    const s = await host.session("u1");
    assert.deepEqual(log.slice(0, 2), ["launch:u1", "prepare:u1"], "the download dir is prepared by the launcher");
    await host.closeUser("u1");
    assert.ok(log.includes("kill:u1"));
    void s;
  } finally {
    await host.closeAll();
    wss.close();
  }
});


// launcher-pipe
test("launcher (pipe mode, the default): Chrome gets --remote-debugging-pipe and NO port flag; a socket 0600 owned by the host uid relays the bytes, one client at a time", async () => {
  const { PassThrough } = await import("node:stream");
  const { connect } = await import("node:net");
  const root = mkdtempSync(join(tmpdir(), "finorch-pipe-"));
  const sockDir = mkdtempSync(join(tmpdir(), "finorch-sock-"));
  const chowned: [string, number, number][] = [];
  const toChrome = new PassThrough();
  const fromChrome = new PassThrough();
  const seen: { args: string[]; stdio: unknown }[] = [];
  const sp = ((_b: string, args: string[], o: { stdio: unknown }) => (seen.push({ args, stdio: o.stdio }), { exitCode: null, stdio: [null, null, null, toChrome, fromChrome], kill() { return true; }, once() { return this; } })) as never;
  const l = new Launcher({ ...cfgFor(root), devtools: "pipe", sockDir, hostUid: 1000, hostGid: 1000, uidBase: 20000, uidCount: 10 }, { spawn: sp, chown: (p, u, g) => void chowned.push([p, u, g]) });
  const r = await l.handle({ id: 1, t: "launch", userId: "u" });
  assert.ok(r.ok && typeof r.sock === "string" && r.port === undefined && r.path === undefined, "a socket path, no port");
  assert.ok(seen[0]!.args.includes("--remote-debugging-pipe"));
  assert.ok(!seen[0]!.args.some((a) => a.startsWith("--remote-debugging-port") || a.startsWith("--remote-debugging-address")), "no TCP DevTools port");
  assert.deepEqual(seen[0]!.stdio, ["ignore", "ignore", "ignore", "pipe", "pipe"]);
  assert.equal(lstatSync(r.sock!).mode & 0o777, 0o600, "only the host's uid may connect");
  assert.deepEqual(chowned.at(-1), [r.sock, 1000, 1000], "given to the host's uid");
  assert.ok(lstatSync(r.sock!).isSocket());
  // bytes go both ways, untouched
  const c = connect(r.sock!);
  await new Promise((res) => c.once("connect", res));
  const got: string[] = [];
  toChrome.on("data", (d) => got.push(String(d)));
  c.write('{"id":1,"method":"Browser.getVersion"}\0');
  const echoed = new Promise<string>((res) => c.once("data", (d) => res(String(d))));
  fromChrome.write('{"id":1,"result":{}}\0');
  assert.equal(await echoed, '{"id":1,"result":{}}\0');
  await new Promise((res) => setTimeout(res, 30));
  assert.equal(got.join(""), '{"id":1,"method":"Browser.getVersion"}\0');
  // a second client while the first is connected is refused
  const c2 = connect(r.sock!);
  await new Promise<void>((res) => (c2.once("close", () => res()), c2.once("error", () => res())));
  assert.equal(c.destroyed, false, "the first client is not disturbed");
  c.destroy();
  await l.handle({ id: 2, t: "kill", userId: "u" });
});


// launcher-no-root-walk
test("launcher: a profile dir that already belongs to the user is NOT walked as root; a legacy dir is, but only after every process of the old and new uid is killed; another user's uid is never handed over", async () => {
  const r = rig();
  // already the user's uid (the chown below makes the dir look so): only the top dir is fixed
  const first = await r.launcher.handle({ id: 1, t: "launch", userId: "mine" });
  assert.ok(first.ok);
  const dir = join(r.root, profileName("mine"));
  mkdirSync(join(dir, "Default"), { recursive: true });
  writeFileSync(join(dir, "Default", "Cookies"), "x");
  const owner = lstatSync(dir).uid;
  const same = new Launcher(cfgFor(r.root, { uidBase: owner >= 1000 ? owner : 20000, uidCount: 5, hostUid: 1, hostGid: 1 }), { spawn: (() => assert.fail("not started")) as never, chown: (p, u, g) => void r.chowned.push([p, u, g]), fileUid, killUid: (u) => void r.killed.push(u), emptyDir: async () => true });
  r.chowned.length = 0;
  if (owner >= 1000) {
    chmodSync(dir, 0o755); // the attacker's trick: break the fast path
    await same.handle({ id: 2, t: "launch", userId: "mine" }).catch(() => undefined);
    assert.ok(!r.chowned.some(([p]) => p.startsWith(join(dir, "Default"))), "nothing below the user's own dir is touched by root");
  }
  // legacy (owned by a uid outside every range): killed first, then walked, hard-linked files skipped
  const legacy = rig();
  const ld = join(legacy.root, profileName("old"));
  mkdirSync(join(ld, "Default"), { recursive: true });
  writeFileSync(join(ld, "Default", "Cookies"), "x");
  writeFileSync(join(legacy.root, "outside-file"), "secret");
  const { linkSync } = await import("node:fs");
  linkSync(join(legacy.root, "outside-file"), join(ld, "Default", "hard"));
  const a = await legacy.launcher.handle({ id: 3, t: "launch", userId: "old" });
  assert.ok(a.ok);
  const lst = lstatSync(ld);
  assert.ok(lst.isDirectory());
  assert.ok(legacy.killed.includes(a.uid!), "the new uid's processes are killed before the walk");
  assert.ok(legacy.chowned.some(([p]) => p === join(ld, "Default", "Cookies")));
  assert.ok(!legacy.chowned.some(([p]) => p === join(ld, "Default", "hard")), "a file with another hard link is skipped (it may be somebody else's)");
  // a dir owned by an uid that belongs to ANOTHER profile is refused, never re-chowned
  const x = rig();
  const dx = join(x.root, profileName("victim"));
  mkdirSync(dx, { mode: 0o700 });
  const owner2 = lstatSync(dx).uid;
  if (owner2 >= 1000) {
    const l2 = new Launcher(cfgFor(x.root, { uidBase: owner2, uidCount: 5, hostUid: 1, hostGid: 1 }), { spawn: (() => assert.fail("not started")) as never, chown: () => assert.fail("no chown"), fileUid, killUid: () => undefined });
    // "victim" holds owner2 after the scan; "thief" is a different profile whose dir is owned by that uid
    const dt = join(x.root, profileName("thief"));
    mkdirSync(dt, { mode: 0o700 });
    const res = await l2.handle({ id: 4, t: "launch", userId: "thief" });
    assert.equal(res.ok, false, "a dir owned by another user's uid is refused");
  }
});

// launcher-underscore-name
test("launcher: a profile name that starts with '_' keeps its uid after a restart; only the downloads dir name is skipped by the scan", async () => {
  const root = mkdtempSync(join(tmpdir(), "finorch-us-"));
  const dir = join(root, profileName("_weird id"));
  assert.ok(profileName("_weird id").startsWith("_"));
  mkdirSync(dir, { mode: 0o700 });
  mkdirSync(join(root, "_downloads"), { mode: 0o700 });
  const owner = lstatSync(dir).uid;
  const base = owner >= 1000 ? owner : 30000;
  if (owner < 1000) {
    try {
      chownSync(dir, base, base);
    } catch {
      return; // not root and not a normal uid: nothing to prove here (the root-run suite does)
    }
  }
  const l = new Launcher(cfgFor(root, { uidBase: base, uidCount: 5, hostUid: 1, hostGid: 1 }), { chown: () => undefined });
  assert.notEqual(l.alloc.uidFor(profileName("a-new-user")), base, "a new user never gets the uid that owns another user's profile, whatever its name starts with");
  assert.equal(l.alloc.uidFor(profileName("_weird id")), base);
});

// client-endpoint-checks
test("launcher client: the host refuses a DevTools endpoint whose socket is not its own, or whose TCP port belongs to another uid", async () => {
  const { checkEndpoint } = await import("./launcher-client.ts");
  const dir = mkdtempSync(join(tmpdir(), "finorch-ep-"));
  const sock = join(dir, "a.sock");
  const { createServer: srv } = await import("node:net");
  const s = srv();
  await new Promise<void>((r) => s.listen(sock, r));
  const me = lstatSync(sock).uid;
  try {
    assert.deepEqual(checkEndpoint({ uid: 20000, sock }, me), { sock, uid: 20000 });
    assert.throws(() => checkEndpoint({ uid: 20000, sock }, me + 1), /not ours/, "a socket another uid planted");
    writeFileSync(join(dir, "plain"), "x");
    assert.throws(() => checkEndpoint({ uid: 20000, sock: join(dir, "plain") }, me), /not ours/, "not a socket");
    assert.throws(() => checkEndpoint({ uid: 0, sock }, me), /bad launcher answer/);
    const tcp = () => `h\n0: 0100007F:2328 00000000:0000 0A 0:0 0:0 0 20001 0 1\n`;
    assert.throws(() => checkEndpoint({ uid: 20000, port: 9000, path: "/devtools/browser/x" }, me, tcp), /another uid/);
    assert.deepEqual(checkEndpoint({ uid: 20001, port: 9000, path: "/devtools/browser/x" }, me, tcp), { port: 9000, path: "/devtools/browser/x", uid: 20001 });
  } finally {
    s.close();
  }
});


// launcher-legacy-order
test("launcher (root): a legacy dir of an old uid: BOTH the old owner's and the new uid's processes are killed BEFORE the first chown; a dir of another range uid or of the host uid is refused", { skip: process.getuid?.() !== 0 }, async () => {
  const log: string[] = [];
  const mk = (cfgo: Partial<LauncherConfig> = {}) => {
    const root = mkdtempSync(join(tmpdir(), "finorch-legacy-"));
    chmodSync(root, 0o755);
    return { root, l: (r: string) => new Launcher(cfgFor(r, { uidBase: 20000, uidCount: 10, hostUid: 1000, hostGid: 1000, ...cfgo }), { spawn: (() => assert.fail("must not start")) as never, chown: (p, u) => void log.push(`chown:${u}:${p.split("/").at(-1)}`), killUid: (u) => void log.push(`kill:${u}`), fileUid, emptyDir: async () => true }) };
  };
  // legacy: owned by the old shared chrome uid 1001, with a nested file
  const a = mk();
  const dir = join(a.root, profileName("old"));
  mkdirSync(join(dir, "Default"), { recursive: true });
  writeFileSync(join(dir, "Default", "Cookies"), "x");
  chownSync(dir, 1001, 1001);
  const res = await a.l(a.root).handle({ id: 1, t: "launch", userId: "old" });
  assert.equal(res.ok, false, "(the fake spawn is refused after the handover: only the handover is under test)");
  const firstChown = log.findIndex((e) => e.startsWith("chown:"));
  const kills = log.map((e, i) => [e, i] as const).filter(([e]) => e.startsWith("kill:"));
  assert.ok(kills.some(([e]) => e === "kill:1001") && kills.some(([e]) => e === "kill:20000"), `both uids killed: ${log}`);
  assert.ok(kills.every(([, i]) => i < firstChown), "every kill comes before the first chown");
  assert.equal(log.at(-1), `chown:20000:${profileName("old")}`, "the top dir is handed over LAST (an interrupted walk is redone)");
  // another user's uid: refused, no chown, no kill of that uid
  for (const [name, owner] of [["thief", 20001], ["hostdir", 1000]] as const) {
    log.length = 0;
    const b = mk();
    const victim = join(b.root, profileName("victim"));
    mkdirSync(victim, { mode: 0o700 });
    chownSync(victim, 20001, 20001);
    const lau = b.l(b.root); // scanned NOW: the victim holds its uid
    const d = join(b.root, profileName(name));
    mkdirSync(d, { mode: 0o700 });
    chownSync(d, owner, owner); // a dir that appears afterwards (a restore, a copy) with somebody else's owner
    const out = await lau.handle({ id: 2, t: "launch", userId: name });
    assert.equal(out.ok, false, name);
    assert.ok(!log.some((e) => e.startsWith("chown:")) && !log.includes(`kill:${owner}`), `${name}: nothing chowned and the owner uid (the victim's, or the host's own) is never killed: ${log}`);
  }
});

// launcher-killall
test("launcher killAllOf: stops what runs (a stopped process cannot fork), kills what is stopped, in D sleep or a zombie leader with live threads; throws when processes will not die; an unreadable /proc entry counts as alive", async () => {
  type P = { pid: number; state: string; unsure: boolean };
  const mkL = (list: (u: number) => P[], signal: (pid: number, s: string, uid: number) => void) =>
    new Launcher(cfgFor(mkdtempSync(join(tmpdir(), "finorch-kill-"))), { listProcs: list, signal: signal as never }) as unknown as { killAllOf(u: number): Promise<void> };
  // a "fork bomb": every scan finds the old processes plus two new children, as long as anything still runs; STOPPED ones cannot fork
  const sent: [number, string][] = [];
  const procs = new Map<number, string>([[1, "S"], [2, "R"]]);
  let next = 100;
  const bomb = mkL(
    (u) => {
      assert.equal(u, 20000);
      if ([...procs.values()].some((s) => s !== "T")) for (let i = 0; i < 2; i++) procs.set(next++, "S"); // children of a running process
      return [...procs].map(([pid, state]) => ({ pid, state, unsure: false }));
    },
    (pid, s) => {
      sent.push([pid, s]);
      if (s === "SIGSTOP") procs.set(pid, "T");
      else procs.delete(pid);
    },
  );
  await bomb.killAllOf(20000);
  assert.equal(procs.size, 0, "everything is gone");
  assert.ok(sent.some(([, s]) => s === "SIGSTOP") && sent.some(([, s]) => s === "SIGKILL"));
  assert.ok(sent.filter(([, s]) => s === "SIGKILL").every(([pid]) => pid > 0));
  // a parent asleep in D (vfork): SIGSTOP never reaches it, so it must be SIGKILLed, and a zombie leader with live threads too
  for (const state of ["D", "Z"]) {
    const live = new Map<number, string>([[7, state]]);
    const log: string[] = [];
    await mkL(
      () => [...live].map(([pid, st]) => ({ pid, state: st, unsure: false })),
      (pid, s) => (log.push(s), s === "SIGKILL" ? live.delete(pid) : undefined),
    ).killAllOf(20000);
    assert.deepEqual(log, ["SIGKILL"], `${state}: killed at once, never waited to be stopped`);
  }
  // never dies
  await assert.rejects(mkL(() => [{ pid: 5, state: "S", unsure: false }], () => undefined).killAllOf(20000), /would not die/);
  // an entry that could not be read (not "gone": e.g. EMFILE) is never reported as dead
  await assert.rejects(mkL(() => [{ pid: 0, state: "?", unsure: true }], () => undefined).killAllOf(20000), /would not die/);
});

// launcher-procsof
test("launcher procsOf: a zombie with other threads alive is alive; a lone zombie is dead; only a gone process is skipped, any other read error is 'unsure'", () => {
  const root = mkdtempSync(join(tmpdir(), "finorch-proc-"));
  const mk = (pid: string, uid: number, state: string, threads: number) => {
    mkdirSync(join(root, pid));
    writeFileSync(join(root, pid, "status"), `Name:\tx\nState:\t${state} (x)\nThreads:\t${threads}\nUid:\t${uid}\t${uid}\t${uid}\t${uid}\n`);
  };
  mk("10", 20000, "S", 1);
  mk("11", 20000, "Z", 3); // main thread exited, two threads run on
  mk("12", 20000, "Z", 1); // dead
  mk("13", 20001, "S", 1); // another user
  mkdirSync(join(root, "14")); // no status file: gone while we scanned (ENOENT)
  mkdirSync(join(root, "15"));
  mkdirSync(join(root, "15", "status")); // reading a directory as a file: EISDIR, not "gone"
  writeFileSync(join(root, "self"), "x"); // not a pid
  const l = new Launcher(cfgFor(mkdtempSync(join(tmpdir(), "finorch-p2-")), {}), { procRoot: root }) as unknown as { procsOf(u: number): { pid: number; state: string; unsure: boolean }[] };
  assert.deepEqual(l.procsOf(20000).sort((a, b) => a.pid - b.pid), [{ pid: 0, state: "?", unsure: true }, { pid: 10, state: "S", unsure: false }, { pid: 11, state: "Z", unsure: false }]);
});

// launcher-stop-without-entry
test("launcher: kill after Chrome already exited by itself still kills the user's daemons; kill for a user that never launched allocates no uid and kills nobody", async () => {
  const r = rig();
  const a = await r.launcher.handle({ id: 1, t: "launch", userId: "u" });
  assert.ok(a.ok);
  r.killed.length = 0;
  (r.procs[0] as unknown as { kill(s: string): void }).kill("SIGTERM"); // main process exits on its own
  await r.launcher.handle({ id: 2, t: "kill", userId: "u" });
  assert.deepEqual(r.killed, [a.uid], "the uid's other processes are killed");
  r.killed.length = 0;
  await r.launcher.handle({ id: 3, t: "kill", userId: "u" }); // again: no entry left
  assert.deepEqual(r.killed, [a.uid], "even with no entry, the uid's processes are killed");
  r.killed.length = 0;
  await r.launcher.handle({ id: 4, t: "kill", userId: "never-launched" });
  assert.deepEqual(r.killed, []);
  assert.equal(r.launcher.alloc.peek(profileName("never-launched")), undefined, "no uid was allocated for it");
});

// launcher-dl-owner
test("launcher (root): a download dir owned by another user's uid (or the host's) is refused: no chown, nothing emptied; the scan also keeps the uid of a download dir whose profile is gone", { skip: process.getuid?.() !== 0 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "finorch-dlown-"));
  chmodSync(root, 0o755);
  mkdirSync(join(root, "_downloads", profileName("gone")), { recursive: true, mode: 0o700 });
  chownSync(join(root, "_downloads", profileName("gone")), 20003, 20003);
  const log: string[] = [];
  const l = new Launcher(cfgFor(root, { uidBase: 20000, uidCount: 10, hostUid: 1000, hostGid: 1000 }), { chown: (p, u) => void log.push(`chown:${u}`), emptyDir: async () => (log.push("empty"), true), killUid: () => undefined });
  assert.equal(l.alloc.peek(profileName("gone")), 20003, "scan claims the uid of an orphaned download dir");
  assert.notEqual(l.alloc.uidFor(profileName("new-user")), 20003);
  // a dir of that uid appears under another name's download dir
  const d = join(root, "_downloads", profileName("thief"));
  mkdirSync(d, { mode: 0o700 });
  chownSync(d, 20003, 20003);
  assert.equal((await l.handle({ id: 1, t: "dl-prepare", userId: "thief" })).ok, false);
  const h = join(root, "_downloads", profileName("hosty"));
  mkdirSync(h, { mode: 0o700 });
  chownSync(h, 1000, 1000);
  assert.equal((await l.handle({ id: 2, t: "dl-prepare", userId: "hosty" })).ok, false);
  assert.deepEqual(log, [], "nothing was chowned or emptied");
});

// launcher-dllist-cap
test("launcher: dl-list of a user-filled directory returns at most 1000 names", async () => {
  const r = rig();
  const dir = join(r.root, "_downloads", profileName("u"));
  mkdirSync(dir, { recursive: true });
  for (let i = 0; i < 1200; i++) writeFileSync(join(dir, `f${i}`), "");
  const l = (await r.launcher.handle({ id: 1, t: "dl-list", userId: "u" })) as { names: string[] };
  assert.equal(l.names.length, 1000);
});


// launcher-kill-escalates
test("launcher killAllOf: processes that keep cancelling each other's stop are SIGKILLed outright after 20 rounds", async () => {
  const sent: string[] = [];
  let alive = true;
  const l = new Launcher(cfgFor(mkdtempSync(join(tmpdir(), "finorch-esc-"))), { listProcs: () => (alive ? [{ pid: 9, state: "S", unsure: false }] : []), signal: ((_p: number, s: string) => (sent.push(s), s === "SIGKILL" ? (alive = false) : undefined)) as never }) as unknown as { killAllOf(u: number): Promise<void> };
  await l.killAllOf(20000); // a STOP never takes effect (the process stays "S"): only the escalation ends it
  assert.equal(sent.filter((s) => s === "SIGSTOP").length, 20);
  assert.equal(sent.at(-1), "SIGKILL");
});

// launcher-no-block
test("launcher: while one user's kill is still sweeping, another user's request is answered (the sweep sleeps asynchronously)", async () => {
  const r = rig();
  let release!: () => void;
  const slow = new Launcher(cfgFor(r.root), { listProcs: () => [{ pid: 9, state: "S", unsure: false }], signal: (() => undefined) as never });
  const t0 = Date.now();
  let settled = false;
  const stuck = (slow as unknown as { killAllOf(u: number): Promise<void> }).killAllOf(20000).catch(() => "threw").finally(() => { settled = true; });
  void release;
  await new Promise((res) => setTimeout(res, 100)); // the sweep is in its sleeps now (40 rounds of 25 ms)
  const answered = Date.now();
  await new Promise<void>((res) => setImmediate(res)); // the event loop is free: a timer/immediate ran while the sweep is pending
  // main-green: judged by order, not by a wall-clock bound (a "< 50 ms" setImmediate failed under the full run's load). A sweep
  // that blocked the loop (a sync sleep) would have ended before the 100 ms timer or the immediate could run.
  assert.ok(answered - t0 >= 100, "the timer ran after its 100 ms");
  assert.equal(settled, false, "the event loop was not blocked by the sweep: the timer and the immediate ran while it was pending");
  assert.equal(await stuck, "threw");
});
