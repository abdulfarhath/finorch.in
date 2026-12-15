// Brings up the whole stack in a cloud container for the live test: Postgres (docker when its daemon runs, else the
// local postgresql service), migrate + seed, the app (server.ts) on a free port with the dev login bypass, and the
// extension built for that port. Never prints .env or a key.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

export const REPO = path.resolve(import.meta.dirname, "../../../..");
export const EXT_DIR = path.join(REPO, "apps/extension/dist");

/** Chrome's id for an unpacked extension: sha256 of its absolute path, first 32 hex digits mapped 0-f to a-p. */
export function unpackedExtensionId(absPath: string): string {
  const hex = createHash("sha256").update(absPath).digest("hex").slice(0, 32);
  return [...hex].map((h) => String.fromCharCode(97 + parseInt(h, 16))).join("");
}

/**
 * The case's file as the app stored it. Live run 4: every case shares the demo user's work session, and the app REPLACES a
 * session file of the same name (putSessionFile updates the row: created_at stays from the first case, updated_at moves),
 * so the second upload case never saw a "new" row although the app said "attached to this work". The upload is seen by
 * its write time (updated_at), not by the row's first creation.
 */
export const STORED_FILE_SQL = "select name from session_files where user_id=$1 and updated_at >= $2 order by updated_at desc limit 1";

/** The .env as a map (values stay in memory; never printed). */
export function readEnv(file = path.join(REPO, ".env")): Record<string, string> {
  if (!fs.existsSync(file)) return {};
  return Object.fromEntries(fs.readFileSync(file, "utf8").split("\n").filter((l) => /^[A-Z_][A-Z0-9_]*=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
}

export const freePort = (): Promise<number> => new Promise((res, rej) => {
  const srv = net.createServer();
  srv.unref();
  srv.on("error", rej);
  srv.listen(0, "127.0.0.1", () => {
    const a = srv.address();
    srv.close(() => (a && typeof a === "object" ? res(a.port) : rej(new Error("no port"))));
  });
});

type Log = (ok: boolean, what: string, detail?: string) => void;

const sh = (cmd: string, args: string[], env: NodeJS.ProcessEnv = process.env, cwd = REPO) => {
  const r = spawnSync(cmd, args, { cwd, env, encoding: "utf8", timeout: 10 * 60_000 });
  return { ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.slice(-1500) };
};

/** Postgres up (docker if its daemon answers, else `service postgresql start`), then migrate + seed. */
export function startDb(log: Log): boolean {
  const ready = () => sh("pg_isready", ["-q", "-h", "localhost"]).ok;
  if (!ready()) {
    if (sh("docker", ["info"]).ok) {
      const r = sh("docker", ["compose", "up", "-d", "--wait", "postgres"]);
      log(r.ok, "Postgres via docker compose", r.ok ? "" : r.out);
    } else {
      const r = sh("service", ["postgresql", "start"]);
      log(r.ok, "Postgres via the local postgresql service (no docker daemon)", r.ok ? "" : r.out);
    }
  }
  if (!ready()) { log(false, "Postgres answers on localhost", "pg_isready failed"); return false; }
  log(true, "Postgres answers on localhost");
  const m = sh("pnpm", ["db:migrate"]);
  log(m.ok, "pnpm db:migrate", m.ok ? "" : m.out);
  const s = sh("pnpm", ["db:seed"]);
  log(s.ok, "pnpm db:seed", s.ok ? "" : s.out);
  return m.ok && s.ok;
}

export function buildExtension(appUrl: string, log: Log): boolean {
  const r = sh("node", ["apps/extension/build.mjs"], { ...process.env, APP_URL: appUrl });
  log(r.ok && fs.existsSync(path.join(EXT_DIR, "manifest.json")), `Extension built for ${appUrl}`, r.ok ? "" : r.out);
  return r.ok;
}

export interface App { url: string; proc: ChildProcess; logFile: string; stop: () => Promise<void> }

/** server.ts on `port` with the dev login bypass; resolves when /login answers (Next compiles on first hit). */
export async function startApp(port: number, extId: string, outDir: string, log: Log): Promise<App | null> {
  const url = `http://localhost:${port}`;
  const logFile = path.join(outDir, "server.log");
  const fd = fs.openSync(logFile, "w");
  const proc = spawn("pnpm", ["exec", "tsx", "--env-file=../../.env", "server.ts"], {
    cwd: path.join(REPO, "apps/web"),
    // Process env wins over --env-file, so these override .env for this app only.
    env: { ...process.env, NODE_ENV: "development", PORT: String(port), APP_URL: url, BETTER_AUTH_URL: url, ORCHESH_DEV_AUTH_BYPASS: "1", EXTENSION_ORIGIN: `chrome-extension://${extId}` },
    stdio: ["ignore", fd, fd],
    detached: true,
  });
  const stop = async () => {
    if (proc.exitCode !== null || !proc.pid) return;
    try { process.kill(-proc.pid, "SIGTERM"); } catch { /* gone already */ }
    for (let i = 0; i < 50 && proc.exitCode === null; i++) await new Promise((r) => setTimeout(r, 100));
    try { process.kill(-proc.pid, "SIGKILL"); } catch { /* gone */ }
  };
  for (const until = Date.now() + 240_000; Date.now() < until; await new Promise((r) => setTimeout(r, 1500))) {
    if (proc.exitCode !== null) break;
    const code = await fetch(`${url}/login`, { redirect: "manual" }).then((r) => r.status).catch(() => 0);
    if (code > 0 && code < 500) { log(true, `App up on ${url} (server.ts, ORCHESH_DEV_AUTH_BYPASS=1)`, `GET /login ${code}`); return { url, proc, logFile, stop }; }
  }
  log(false, `App up on ${url}`, fs.readFileSync(logFile, "utf8").slice(-1200));
  await stop();
  return null;
}
