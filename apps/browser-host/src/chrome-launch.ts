// D-srv: start one Chrome per user with its own profile directory. The DevTools port is 127.0.0.1 only and random
// (--remote-debugging-port=0), never published; the host reads it from DevToolsActivePort in the profile.
import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, chownSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface Launched {
  proc: ChildProcess;
  wsUrl: string;
  kill(): void;
}

export const VIEW = { width: 1280, height: 800 } as const;

/**
 * Profile dir name from a user id: letters, digits, `-` and `_` only (never a path part from outside), plus a short hash
 * of the exact id so two ids that clean to the same text ("a/b" and "a_b") never share one profile (logins, cookies).
 */
export function profileName(userId: string): string {
  const n = userId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 60);
  if (!userId || !n) throw new Error("bad user id");
  return `${n}-${createHash("sha256").update(userId).digest("hex").slice(0, 12)}`;
}

/**
 * The environment Chrome gets: only what it needs. The host's own env (BROWSER_HOST_SECRET, database or cloud keys, ...)
 * is never passed on, so a page that breaks into the browser process finds none of it.
 */
export function chromeEnv(profileDir: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return {
    HOME: profileDir,
    PATH: base.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    TMPDIR: base.TMPDIR ?? tmpdir(),
    ...(base.DISPLAY ? { DISPLAY: base.DISPLAY } : {}),
  };
}

export function chromeArgs(dir: string, o: { noSandbox: boolean; proxy?: string; pipe?: boolean }): string[] {
  return [
    "--headless=new",
    // pipe: DevTools over fds 3 and 4 (the root launcher relays them); no TCP port exists for another user's Chrome to find.
    ...(o.pipe ? ["--remote-debugging-pipe"] : ["--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1"]),
    `--user-data-dir=${dir}`,
    `--window-size=${VIEW.width},${VIEW.height}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-dev-shm-usage",
    "--disable-background-networking",
    "--disable-extensions",
    // shortcut: --no-sandbox only when CHROME_NO_SANDBOX=1 is set on purpose (the ECS Fargate task cannot give Chrome user namespaces) — upgrade: EC2-backed ECS with a seccomp profile, or one task per user with a hardened runtime
    ...(o.noSandbox ? ["--no-sandbox"] : []),
    // Every connection goes through the host's egress proxy, which checks the CONNECTED address (egress-proxy.ts);
    // `<-loopback>` makes Chrome send even 127.0.0.1 through it (it would bypass a proxy by default).
    // UDP cannot go through an HTTP proxy: no QUIC, and WebRTC only through the proxy.
    ...(o.proxy ? [`--proxy-server=${o.proxy}`, "--proxy-bypass-list=<-loopback>", "--disable-quic", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"] : []),
    "about:blank",
  ];
}

/** `--no-sandbox` is OFF unless CHROME_NO_SANDBOX=1 is set on purpose. Running as root no longer turns it on by itself. */
export const sandboxOff = (env: NodeJS.ProcessEnv = process.env): boolean => env.CHROME_NO_SANDBOX === "1";

/**
 * The user and group Chrome runs as: CHROME_UID / CHROME_GID (numbers). It must NOT be the host's own: the host holds the
 * secret in its memory and its /proc/<pid>/environ, and a Chrome under another uid cannot read either (a same-uid Chrome
 * could). Unset = same uid (dev on a laptop). The host process needs CAP_SETUID / CAP_SETGID to spawn under another uid.
 */
export function chromeIds(env: NodeJS.ProcessEnv = process.env, hostUid: number | undefined = process.getuid?.()): { uid: number; gid: number } | undefined {
  if (!env.CHROME_UID) return undefined;
  const uid = Number(env.CHROME_UID);
  const gid = Number(env.CHROME_GID ?? env.CHROME_UID);
  if (!Number.isInteger(uid) || !Number.isInteger(gid) || uid < 1 || gid < 1) throw new Error("CHROME_UID / CHROME_GID must be whole numbers above 0");
  if (uid === hostUid) throw new Error("CHROME_UID must differ from the host's own uid");
  return { uid, gid };
}

export interface LaunchOptions {
  /** `http://127.0.0.1:PORT` of the egress proxy. */
  proxy?: string;
  /** Tests give fakes (chown needs root). */
  fsOps?: { chown: typeof chownSync; chmod: typeof chmodSync; stat?: (p: string) => { mode: number; uid: number; gid: number } };
  ids?: { uid: number; gid: number } | undefined;
}

export async function launchChrome(profileRoot: string, userId: string, bin = process.env.CHROME_BIN ?? "/usr/bin/google-chrome", spawnFn: typeof spawn = spawn, o: LaunchOptions = {}): Promise<Launched> {
  const dir = join(profileRoot, profileName(userId));
  const ids = "ids" in o ? o.ids : chromeIds();
  const fsOps = o.fsOps ?? { chown: chownSync, chmod: chmodSync };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // One profile dir per user, owner-only: with a chrome uid it belongs to that uid, so the host's own files stay out of reach.
  // Root has no CAP_FOWNER (dropped), so it cannot chmod a dir that already belongs to the chrome uid. From the 2nd launch the
  // dir is already 700 and the chrome uid's: nothing to do. Otherwise: chown to root (CAP_CHOWN), chmod (now root's own), chown to chrome.
  const st = (fsOps.stat ?? statSync)(dir);
  const done = (st.mode & 0o777) === 0o700 && (!ids || (st.uid === ids.uid && st.gid === ids.gid));
  if (!done) {
    if (ids) fsOps.chown(dir, 0, 0);
    fsOps.chmod(dir, 0o700);
    if (ids) fsOps.chown(dir, ids.uid, ids.gid);
  }
  rmSync(join(dir, "DevToolsActivePort"), { force: true });
  const proc = spawnFn(bin, chromeArgs(dir, { noSandbox: sandboxOff(), ...(o.proxy ? { proxy: o.proxy } : {}) }), { stdio: "ignore", env: chromeEnv(dir), ...(ids ? { uid: ids.uid, gid: ids.gid } : {}) });
  const file = join(dir, "DevToolsActivePort");
  for (let i = 0; i < 100; i++) {
    if (proc.exitCode !== null) throw new Error("chrome exited at start");
    if (existsSync(file)) {
      const [port, path] = readFileSync(file, "utf8").split("\n");
      if (port && path) return { proc, wsUrl: `ws://127.0.0.1:${port}${path}`, kill: () => void proc.kill("SIGTERM") };
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  proc.kill("SIGKILL");
  throw new Error("chrome did not open its DevTools port");
}
