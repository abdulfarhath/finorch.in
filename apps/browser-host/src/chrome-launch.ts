// D-srv: start one Chrome per user with its own profile directory. The DevTools port is 127.0.0.1 only and random
// (--remote-debugging-port=0), never published; the host reads it from DevToolsActivePort in the profile.
import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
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

export function chromeArgs(dir: string, o: { noSandbox: boolean; allowPrivate?: boolean }): string[] {
  return [
    "--headless=new",
    "--remote-debugging-port=0",
    "--remote-debugging-address=127.0.0.1",
    `--user-data-dir=${dir}`,
    `--window-size=${VIEW.width},${VIEW.height}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-dev-shm-usage",
    "--disable-background-networking",
    "--disable-extensions",
    // shortcut: --no-sandbox only when CHROME_NO_SANDBOX=1 is set on purpose (the ECS Fargate task cannot give Chrome user namespaces) — upgrade: EC2-backed ECS with a seccomp profile, or one task per user with a hardened runtime
    ...(o.noSandbox ? ["--no-sandbox"] : []),
    "about:blank",
  ];
}

/** `--no-sandbox` is OFF unless CHROME_NO_SANDBOX=1 is set on purpose. Running as root no longer turns it on by itself. */
export const sandboxOff = (env: NodeJS.ProcessEnv = process.env): boolean => env.CHROME_NO_SANDBOX === "1";

export async function launchChrome(profileRoot: string, userId: string, bin = process.env.CHROME_BIN ?? "/usr/bin/google-chrome", spawnFn: typeof spawn = spawn): Promise<Launched> {
  const dir = join(profileRoot, profileName(userId));
  mkdirSync(dir, { recursive: true });
  rmSync(join(dir, "DevToolsActivePort"), { force: true });
  const proc = spawnFn(bin, chromeArgs(dir, { noSandbox: sandboxOff() }), { stdio: "ignore", env: chromeEnv(dir) });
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
