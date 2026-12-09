// D-srv-harden: the root launcher. A tiny process the host forks BEFORE it drops root. It is the only code that runs as root
// after start-up, and it does four things only: validate a profile name, give that user's profile dir (and download dir) to
// that user's own uid, start Chrome as that uid with FIXED args, environment and proxy URL, and hand back the DevTools port.
// It takes nothing from the host but a user id (and a download file name): no path, flag, environment or command line.
// Every user gets a uid of their own (uid-alloc.ts), so one compromised Chrome cannot read another user's profile, cookies or
// DevToolsActivePort, and the host (an unprivileged uid) can read none of them either.
import { type ChildProcess, spawn } from "node:child_process";
import { type Server, type Socket, createServer } from "node:net";
import { constants, lchownSync, chmodSync, opendirSync, closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { chromeArgs, chromeEnv, profileName } from "./chrome-launch.ts";
import { checkDevtoolsOwner } from "./devtools-owner.ts";
import { GUID_RE } from "./guid.ts";
import { UidAllocator, checkRange } from "./uid-alloc.ts";

export interface LauncherConfig {
  profileRoot: string;
  chromeBin: string;
  /** `http://127.0.0.1:PORT` of the egress proxy. Fixed when the launcher is forked; no message can change it. */
  proxy: string;
  noSandbox: boolean;
  /** How the host talks DevTools to Chrome: `pipe` (default; a Unix socket the launcher relays, no TCP port) or `port` (loopback TCP, checked by owner uid). */
  devtools?: "pipe" | "port";
  /** pipe mode: where the per-user sockets live (a root-owned dir, mode 711); each socket is 0600 and owned by the host's uid. */
  sockDir?: string;
  /** The longest the user-run emptying child may take before SIGKILL (default 30 s; tests shorten it). */
  emptyMs?: number;
  uidBase: number;
  uidCount: number;
  hostUid: number;
  hostGid: number;
}

export interface LauncherDeps {
  spawn?: typeof spawn;
  chown?: (path: string, uid: number, gid: number) => void;
  readTcp?: () => string;
  /** How many 100 ms polls to wait for the DevTools file. */
  polls?: number;
  killGraceMs?: number;
  /** Tests only: the uid a file written by the (fake) Chrome of `uid` really has, when the test is not root and cannot chown. */
  fileUid?: (uid: number) => number;
  /** Tests only: empty a download dir as `uid` (the real one needs root to switch uid). */
  emptyDir?: (dir: string, uid: number) => Promise<boolean>;
  /** Tests only: kill every process of a uid (the real one scans /proc and needs root). */
  killUid?: (uid: number) => void | Promise<void>;
  /** The longest the user-run emptying child may take before SIGKILL (default 30 s). */
  emptyMs?: number;
  /** Tests only: the process list and signal sender of killAllOf. */
  listProcs?: (uid: number) => { pid: number; state: string; unsure: boolean }[];
  signal?: (pid: number, sig: NodeJS.Signals, uid: number) => void;
  /** Tests only: where /proc is. */
  procRoot?: string;
}

const userId = z.string().min(1).max(100);
export const zLauncherMsg = z.discriminatedUnion("t", [
  z.strictObject({ id: z.int(), t: z.literal("launch"), userId }),
  z.strictObject({ id: z.int(), t: z.literal("kill"), userId }),
  z.strictObject({ id: z.int(), t: z.literal("dl-prepare"), userId }),
  z.strictObject({ id: z.int(), t: z.literal("dl-read"), userId, guid: z.string().max(64), max: z.int().min(1).max(64 * 1024 * 1024) }),
  z.strictObject({ id: z.int(), t: z.literal("dl-wipe"), userId, guid: z.string().max(64) }),
  z.strictObject({ id: z.int(), t: z.literal("dl-list"), userId }),
]);
export type LauncherMsg = z.infer<typeof zLauncherMsg>;
export type LauncherReply = { id: number; ok: true; port?: number; path?: string; sock?: string; uid?: number; bytes?: Buffer; names?: string[] } | { id: number; ok: false; error: string };

const DL_ROOT = "_downloads";
/** A directory the other uids must be able to walk through (mode 711). The launcher's umask is 077, so make it with 022 on purpose. */
function mkdir711(dir: string): void {
  const old = process.umask(0o022);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o711 });
  } finally {
    process.umask(old);
  }
}
/** Run as the user: empty the directory named by argv[1] (children only; the dir itself stays). */
/**
 * Run EMPTY_DIR as the user. ASYNC with SIGKILL on a timer: the child belongs to the user, who can SIGSTOP it; a synchronous wait (or
 * SIGTERM) would then freeze this root process, and with it every other user's browser. SIGKILL from root always works.
 */
function emptyAs(dir: string, uid: number, ms = 30_000): Promise<boolean> {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, ["-e", EMPTY_DIR, dir], { uid, gid: uid, cwd: "/", env: {}, stdio: "ignore" });
    const t = setTimeout(() => c.kill("SIGKILL"), ms);
    c.once("error", () => (clearTimeout(t), resolve(false)));
    c.once("exit", (code) => (clearTimeout(t), resolve(code === 0)));
  });
}
const EMPTY_DIR = `const fs=require("fs");const d=process.argv[1];for(const n of fs.readdirSync(d))fs.rmSync(d+"/"+n,{recursive:true,force:true})`;
const MAX_WALK = 200_000;
const PATH_RE = /^\/devtools\/browser\/[A-Za-z0-9-]{8,64}$/;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class Launcher {
  readonly alloc: UidAllocator;
  private readonly procs = new Map<string, { proc: ChildProcess; uid: number; relay?: Server }>();
  private readonly sp: typeof spawn;
  private readonly chown: (p: string, u: number, g: number) => void;
  private readonly readTcp: () => string;
  private readonly polls: number;
  private readonly graceMs: number;
  private readonly fileUid: (uid: number) => number;
  private readonly emptyDir: (dir: string, uid: number) => Promise<boolean>;
  private readonly killUid: (uid: number) => void | Promise<void>;
  private readonly killUidNow: (uid: number) => void;
  private readonly busy = new Map<string, Promise<unknown>>();

  constructor(readonly cfg: LauncherConfig, private readonly deps: LauncherDeps = {}) {
    checkRange({ base: cfg.uidBase, count: cfg.uidCount }, [cfg.hostUid, cfg.hostGid]);
    if (cfg.hostUid < 1) throw new Error("the host's own uid must not be root");
    this.alloc = new UidAllocator({ base: cfg.uidBase, count: cfg.uidCount });
    this.sp = deps.spawn ?? spawn;
    this.chown = deps.chown ?? lchownSync;
    this.readTcp = deps.readTcp ?? (() => readFileSync("/proc/net/tcp", "utf8"));
    this.polls = deps.polls ?? 100;
    this.graceMs = deps.killGraceMs ?? 3000;
    this.fileUid = deps.fileUid ?? ((u) => u);
    this.emptyDir = deps.emptyDir ?? ((d, u) => emptyAs(d, u, deps.emptyMs ?? cfg.emptyMs));
    this.killUid = deps.killUid ?? ((u) => this.killAllOf(u));
    this.killUidNow = deps.killUid ? (u) => void deps.killUid!(u) : (u) => this.killAllOfNow(u);
    this.scan();
  }

  /** Rebuild the uid map from who owns each existing profile dir (the only record; nothing else is stored). */
  private scan(): void {
    mkdir711(this.cfg.profileRoot);
    for (const name of readdirSync(this.cfg.profileRoot)) {
      if (name === DL_ROOT) continue; // exactly this name: a profile name that merely starts with "_" (a cleaned user id) is a real profile and keeps its uid
      const st = lstatSync(join(this.cfg.profileRoot, name));
      if (st.isDirectory()) this.alloc.claim(name, st.uid);
    }
    // a download dir whose profile dir is gone still belongs to its uid: keep that uid out of other users' hands
    try {
      for (const name of readdirSync(join(this.cfg.profileRoot, DL_ROOT))) {
        const st = lstatSync(join(this.cfg.profileRoot, DL_ROOT, name));
        if (st.isDirectory()) this.alloc.claim(name, st.uid);
      }
    } catch {
      /* no downloads dir yet */
    }
  }

  /** Requests of ONE user run one after the other (a launch racing a kill or a second launch would leave a stray Chrome). */
  async handle(raw: unknown): Promise<LauncherReply> {
    const id = typeof (raw as { id?: unknown } | null)?.id === "number" ? (raw as { id: number }).id : -1;
    const m = zLauncherMsg.safeParse(raw);
    if (!m.success) return { id, ok: false, error: "bad_request" };
    const key = m.data.userId;
    const run = (this.busy.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => this.run(m.data));
    this.busy.set(key, run);
    try {
      return await run;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException | undefined)?.code;
      console.error("[launcher]", m.data.t, code ?? (e instanceof Error ? e.message : typeof e)); // an fs error carries a path in its message: log its code instead
      return { id, ok: false, error: `${m.data.t}_failed` };
    } finally {
      if (this.busy.get(key) === run) this.busy.delete(key);
    }
  }

  private async run(m: LauncherMsg): Promise<LauncherReply> {
    const profile = profileName(m.userId);
    switch (m.t) {
      case "launch": {
        const r = await this.launch(profile);
        return { id: m.id, ok: true, ...r };
      }
      case "kill":
        await this.stop(profile);
        return { id: m.id, ok: true };
      case "dl-prepare":
        await this.dlPrepare(profile);
        return { id: m.id, ok: true };
      case "dl-read": {
        const bytes = this.dlRead(profile, m.guid, m.max);
        return { id: m.id, ok: true, ...(bytes ? { bytes } : {}) };
      }
      case "dl-wipe":
        this.dlWipe(profile, m.guid);
        return { id: m.id, ok: true };
      case "dl-list":
        return { id: m.id, ok: true, names: this.dlList(profile) };
    }
  }

  // ── profile dir ───────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Every live process of `uid`: pid, /proc state letter. A zombie LEADER whose other threads still run (the main thread called
   * pthread_exit) counts as alive. Only "gone already" errors are ignored; any other error means "cannot tell" (unsure).
   */
  private procsOf(uid: number): { pid: number; state: string; unsure: boolean }[] {
    const root = this.deps.procRoot ?? "/proc";
    const out: { pid: number; state: string; unsure: boolean }[] = [];
    let names: string[];
    try {
      names = readdirSync(root);
    } catch {
      return [{ pid: 0, state: "?", unsure: true }];
    }
    for (const n of names) {
      if (!/^\d+$/.test(n)) continue;
      try {
        const status = readFileSync(`${root}/${n}/status`, "utf8");
        if (Number(/^Uid:\s+(\d+)/m.exec(status)?.[1]) !== uid) continue;
        const state = /^State:\s+(\w)/m.exec(status)?.[1] ?? "?";
        const threads = Number(/^Threads:\s+(\d+)/m.exec(status)?.[1] ?? 1);
        if (state === "X" || (state === "Z" && threads <= 1)) continue; // dead already (a zombie waits for its parent to reap it)
        out.push({ pid: Number(n), state, unsure: false });
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code !== "ENOENT" && code !== "ESRCH") out.push({ pid: 0, state: "?", unsure: true });
      }
    }
    return out;
  }

  /** Signal a pid only if it still belongs to `uid` (a pid read a moment ago may have been reused by another user's process). */
  private signalIfUid(pid: number, sig: NodeJS.Signals, uid: number): void {
    const status = readFileSync(`/proc/${pid}/status`, "utf8");
    if (Number(/^Uid:\s+(\d+)/m.exec(status)?.[1]) === uid) process.kill(pid, sig);
  }

  /** One scan-and-signal round. A process already stopped, or asleep in D (a parent in vfork: SIGSTOP never reaches it), gets SIGKILL: a pending kill blocks any further fork. Everything else is STOPPED first. Returns how many were found. */
  private sweepOnce(uid: number, killAll = false): number {
    const list = this.deps.listProcs ?? ((u: number) => this.procsOf(u));
    const sig = this.deps.signal ?? ((pid: number, s: NodeJS.Signals, u: number) => this.signalIfUid(pid, s, u));
    const procs = list(uid);
    for (const p of procs) {
      if (p.pid <= 0) continue;
      try {
        // a zombie leader with live threads never shows as stopped: kill the whole thread group right away
        sig(p.pid, killAll || p.state === "T" || p.state === "t" || p.state === "D" || p.state === "Z" ? "SIGKILL" : "SIGSTOP", uid);
      } catch {
        /* gone, or not allowed: the next scan decides */
      }
    }
    return procs.length;
  }

  /**
   * Every process of this uid is killed (a daemon that detached from Chrome outlives `kill` of the main pid). A plain scan-and-SIGKILL loses
   * to a fork bomb (children born after each scan survive the round), so what is running is STOPPED (a stopped process cannot fork) and what
   * is already stopped is killed, round after round until a scan finds nothing. ASYNC with a short sleep between rounds, so other users'
   * requests are served meanwhile. Throws when it cannot get to zero.
   */
  private async killAllOf(uid: number): Promise<void> {
    for (let round = 0; round < 40; round++) {
      if (round > 0) await sleep(25);
      if (this.sweepOnce(uid, round >= 20) === 0) return; // from round 20 on: SIGKILL everything (a pair tracing each other can cancel stops forever; the nproc limit bounds a bomb)
    }
    throw new Error("processes of that uid would not die"); // a handover walk must not start with a racer alive
  }

  /** Shutdown only (synchronous, best effort): the launcher is going away and no Chrome may outlive it. */
  private killAllOfNow(uid: number): void {
    for (let round = 0; round < 5; round++) if (this.sweepOnce(uid) === 0) return;
  }

  /**
   * Walk a tree and give it to `uid`. ONLY for a legacy dir (owned by an uid that is not this user's), and only when no process of the
   * old owner or of the new uid exists: nobody can swap a directory for a symlink under the walk. Regular files with other hard links are skipped.
   */
  private chownTree(path: string, uid: number, budget: { n: number }): void {
    if (++budget.n > MAX_WALK) throw new Error("profile tree too large to hand over");
    const st = lstatSync(path);
    if (!st.isDirectory() && st.nlink > 1) return;
    if (st.isDirectory()) for (const n of readdirSync(path)) this.chownTree(join(path, n), uid, budget);
    this.chown(path, uid, uid); // lchown: a symlink itself is given away, never followed. The top dir goes LAST: an interrupted walk is redone at the next launch
  }

  /** One directory (no walk below it): root, mode 700, owner `uid`. Root has no CAP_FOWNER: chown to root, chmod, chown to the user. */
  private fixTop(dir: string, uid: number): void {
    const st = lstatSync(dir);
    if ((st.mode & 0o777) === 0o700 && st.uid === uid && st.gid === uid) return;
    this.chown(dir, 0, 0);
    chmodSync(dir, 0o700);
    this.chown(dir, uid, uid);
  }

  /** The profile dir is a REAL directory (not a symlink), mode 700, owned by the user's uid. The tree below it is never walked for a dir that is already the user's. */
  private async ensureDir(dir: string, uid: number): Promise<void> {
    let st = lstatSync(dir, { throwIfNoEntry: false });
    if (!st) {
      mkdirSync(dir, { mode: 0o700 });
      st = lstatSync(dir);
    }
    if (!st.isDirectory()) throw new Error("profile path is not a directory");
    if (st.uid === uid) return void this.fixTop(dir, uid);
    if (this.alloc.has(st.uid) || st.uid === this.cfg.hostUid) throw new Error("profile dir belongs to another user's uid"); // never hand one user's files to another, and never kill the host
    // legacy: a dir of the old shared chrome uid (or root). Nothing of that uid may still run while the tree is handed over.
    if (st.uid !== 0) await this.killUid(st.uid);
    await this.killUid(uid);
    this.chown(dir, 0, 0);
    chmodSync(dir, 0o700);
    this.chownTree(dir, uid, { n: 0 });
  }

  private profileDir = (profile: string): string => join(this.cfg.profileRoot, profile);
  private dlDir = (profile: string): string => join(this.cfg.profileRoot, DL_ROOT, profile);

  // ── Chrome ────────────────────────────────────────────────────────────────────────────────────────────────

  private async launch(profile: string): Promise<{ port?: number; path?: string; sock?: string; uid: number }> {
    const uid = this.alloc.uidFor(profile);
    await this.stop(profile); // one Chrome per user
    const dir = this.profileDir(profile);
    await this.ensureDir(dir, uid);
    const pipe = (this.cfg.devtools ?? "pipe") === "pipe";
    const file = join(dir, "DevToolsActivePort");
    rmSync(file, { force: true });
    const proc = this.sp(this.cfg.chromeBin, chromeArgs(dir, { noSandbox: this.cfg.noSandbox, proxy: this.cfg.proxy, pipe }), {
      stdio: pipe ? ["ignore", "ignore", "ignore", "pipe", "pipe"] : "ignore",
      cwd: dir,
      env: chromeEnv(dir, { PATH: "/usr/local/bin:/usr/bin:/bin", TMPDIR: dir }),
      uid,
      gid: uid,
    });
    const entry: { proc: ChildProcess; uid: number; relay?: Server } = { proc, uid };
    this.procs.set(profile, entry);
    proc.once("exit", () => {
      entry.relay?.close();
    });
    try {
      if (pipe) return { sock: await this.relay(profile, entry), uid };
      for (let i = 0; i < this.polls; i++) {
        if (proc.exitCode !== null) throw new Error("chrome exited at start");
        const r = this.readActivePort(file, this.fileUid(uid));
        if (r) {
          checkDevtoolsOwner(r.port, uid, this.readTcp);
          return { ...r, uid };
        }
        await sleep(100);
      }
      throw new Error("chrome did not open its DevTools port");
    } catch (e) {
      await this.stop(profile);
      throw e;
    }
  }

  /**
   * pipe mode: Chrome's fd 3 (it reads) and fd 4 (it writes) are joined to ONE Unix socket in the root-owned sock dir. The socket is
   * 0600 and owned by the host's uid, so only the host can connect (no other user's Chrome can: not a TCP port, not a file they may open).
   * The bytes are passed on untouched (NUL-framed JSON); the launcher never parses them. One client at a time.
   */
  private async relay(profile: string, entry: { proc: ChildProcess; relay?: Server }): Promise<string> {
    const dir = this.cfg.sockDir;
    if (!dir) throw new Error("no sock dir");
    mkdir711(dir);
    const path = join(dir, `${profile}.sock`);
    rmSync(path, { force: true });
    const toChrome = entry.proc.stdio[3];
    const fromChrome = entry.proc.stdio[4];
    if (!toChrome || !fromChrome || !("write" in toChrome)) throw new Error("no devtools pipe");
    let client: Socket | undefined;
    const srv = createServer((s) => {
      if (client) return void s.destroy();
      client = s;
      s.on("error", () => s.destroy());
      s.on("data", (d) => void (toChrome as NodeJS.WritableStream).write(d));
      s.on("close", () => (client = undefined));
    });
    fromChrome.on("data", (d) => client?.write(d));
    fromChrome.on("close", () => client?.destroy()); // Chrome is gone: the host's side sees the close
    fromChrome.on("error", () => undefined);
    toChrome.on("error", () => undefined);
    entry.relay = srv;
    await new Promise<void>((res, rej) => (srv.once("error", rej), srv.listen(path, res)));
    chmodSync(path, 0o600);
    this.chown(path, this.cfg.hostUid, this.cfg.hostGid);
    return path;
  }

  /** The file is written by the user's Chrome: read it as untrusted. No symlink, a regular file of that uid, small, a sane port and path. */
  private readActivePort(file: string, uid: number): { port: number; path: string } | undefined {
    let fd: number | undefined;
    try {
      fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const st = fstatSync(fd);
      if (!st.isFile() || st.uid !== uid || st.size > 512) return undefined;
      const buf = Buffer.alloc(st.size);
      readSync(fd, buf, 0, st.size, 0);
      const [p, path] = buf.toString("utf8").split("\n");
      const port = Number(p);
      if (!/^\d{1,5}$/.test(p ?? "") || port < 1024 || port > 65535 || !path || !PATH_RE.test(path)) return undefined;
      return { port, path };
    } catch {
      return undefined;
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }

  private async stop(profile: string): Promise<void> {
    const p = this.procs.get(profile);
    if (!p) {
      const u = this.alloc.peek(profile); // never allocate a uid just to kill
      if (u !== undefined) await this.killUid(u);
      return;
    } // Chrome's main process may have exited on its own; a daemon of the user may not
    this.procs.delete(profile);
    p.relay?.close();
    if (p.proc.exitCode !== null) return void (await this.killUid(p.uid));
    const gone = new Promise<void>((r) => p.proc.once("exit", () => r()));
    p.proc.kill("SIGTERM");
    const t = setTimeout(() => p.proc.kill("SIGKILL"), this.graceMs);
    t.unref();
    await Promise.race([gone, sleep(this.graceMs + 500)]);
    clearTimeout(t);
    await this.killUid(p.uid); // helpers and any process Chrome left behind (setsid): none may outlive the session
  }

  killAll(): void {
    for (const { proc, relay, uid } of this.procs.values()) {
      relay?.close();
      proc.kill("SIGKILL");
      try {
        this.killUidNow(uid);
      } catch {
        /* the others still must go */
      }
    }
    this.procs.clear();
  }

  // ── downloads ─────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Empty the user's download dir. The Chrome of that user may be running and may swap entries for symlinks at any moment, so root
   * does NOT delete anything here: the contents are removed by a child running as the user's own uid (the worst it can do is delete
   * the user's own files). Root only makes the (root-parented, so un-swappable) top dir and gives it to the user.
   */
  private async dlPrepare(profile: string): Promise<void> {
    const uid = this.alloc.uidFor(profile);
    const root = join(this.cfg.profileRoot, DL_ROOT);
    mkdir711(root);
    const dir = this.dlDir(profile);
    const st = lstatSync(dir, { throwIfNoEntry: false });
    if (st && !st.isDirectory()) rmSync(dir, { force: true }); // a file or symlink in the dir's place (the parent is root's: only root could have put it there)
    if (!lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir, { mode: 0o700 });
    const dst = lstatSync(dir);
    if (dst.uid !== uid && (this.alloc.has(dst.uid) || dst.uid === this.cfg.hostUid)) throw new Error("download dir belongs to another user's uid");
    this.fixTop(dir, uid);
    if (!(await this.emptyDir(dir, uid))) throw new Error("download dir could not be emptied");
  }

  private dlRead(profile: string, guid: string, max: number): Buffer | undefined {
    if (!GUID_RE.test(guid)) return undefined;
    let fd: number | undefined;
    try {
      fd = openSync(join(this.dlDir(profile), guid), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const st = fstatSync(fd);
      if (!st.isFile() || st.uid !== this.fileUid(this.alloc.uidFor(profile)) || st.size < 1 || st.size > max) return undefined;
      const buf = Buffer.alloc(st.size);
      return readSync(fd, buf, 0, st.size, 0) === st.size ? buf : undefined;
    } catch {
      return undefined;
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }

  private dlWipe(profile: string, guid: string): void {
    if (!GUID_RE.test(guid)) return;
    for (const s of ["", ".crdownload"]) {
      try {
        rmSync(join(this.dlDir(profile), guid + s), { force: true }); // one name, not recursive: a symlink is removed itself, a directory is refused
      } catch {
        /* a directory of that name: left alone */
      }
    }
  }

  private dlList(profile: string): string[] {
    try {
      const d = opendirSync(this.dlDir(profile));
      try {
        const names: string[] = [];
        for (let e = d.readSync(); e && names.length < 1000; e = d.readSync()) names.push(e.name); // a user-filled dir: at most 1000 entries are even read
        return names;
      } finally {
        d.closeSync();
      }
    } catch {
      return [];
    }
  }
}
