// D-srv: start one Chrome per user with its own profile directory. The DevTools port is 127.0.0.1 only and random
// (--remote-debugging-port=0), never published; the host reads it from DevToolsActivePort in the profile.
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

export interface Launched {
  proc: ChildProcess;
  wsUrl: string;
  kill(): void;
}

export const VIEW = { width: 1280, height: 800 } as const;

/** Profile dir name from a user id: letters, digits, `-` and `_` only (never a path part from outside). */
export function profileName(userId: string): string {
  const n = userId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80);
  if (!n) throw new Error("bad user id");
  return n;
}

export function chromeArgs(dir: string, o: { noSandbox: boolean }): string[] {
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
    ...(o.noSandbox ? ["--no-sandbox"] : []),
    "about:blank",
  ];
}

export async function launchChrome(profileRoot: string, userId: string, bin = process.env.CHROME_BIN ?? "/usr/bin/google-chrome"): Promise<Launched> {
  const dir = join(profileRoot, profileName(userId));
  mkdirSync(dir, { recursive: true });
  rmSync(join(dir, "DevToolsActivePort"), { force: true });
  const proc = spawn(bin, chromeArgs(dir, { noSandbox: process.env.CHROME_NO_SANDBOX === "1" || process.getuid?.() === 0 }), { stdio: "ignore" });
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
