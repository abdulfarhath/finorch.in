// D-srv: the browser-host process. HOST_MODE=one_run (D-cloudrun2): one Chrome, one worker, one run per process; the host
// dials home (DIAL_URL, START_TICKET, RUN_ID) and has no port. Any other value: the multi-user mode below (dev, until the
// one-run path is proven).
// Multi-user mode: Env: BROWSER_HOST_SECRET or BROWSER_HOST_SECRET_FILE (>= 16 chars), APP_URL (the engine), EXTENSION_ORIGIN,
// EXT_DIST (built extension, default ./ext-dist), PROFILE_ROOT, HOST_BIND (default 127.0.0.1), HOST_PORT (default 4300).
// As root (the container): HOST_UID / HOST_GID (the user the host becomes), CHROME_UID_BASE / CHROME_UID_COUNT (the range of one uid per
// user, default 20000 / 10000), CHROME_BIN, CHROME_NO_SANDBOX. Order: read the secret and the extension, bind the port, start the egress
// proxy, fork the root launcher, THEN drop to HOST_UID. Not root (dev laptop): no launcher, Chrome runs under the same uid.
import { extraPortsFromEnv } from "./egress-proxy.ts";
import { BrowserHost, createControlServer, takeSecret } from "./host.ts";
import { LauncherClient } from "./launcher-client.ts";
import { dropPrivileges } from "./privs.ts";
import { OneRun } from "./one-run.ts";
import { readDist } from "./worker-vm.ts";

// A fault in one user's session or in the proxy must never take every user's browser down: log it, keep running.
// (Only the message is logged: a stack or an error object could carry request data.)
process.on("unhandledRejection", (e) => console.error("[host] unhandled rejection:", e instanceof Error ? e.message : typeof e));
process.on("uncaughtException", (e) => console.error("[host] uncaught exception:", e instanceof Error ? e.message : typeof e));

const need = (k: string): string => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is not set`);
  return v;
};
const whole = (k: string, d?: number): number => {
  const v = process.env[k] ?? (d === undefined ? undefined : String(d));
  if (!v || !/^\d{1,9}$/.test(v)) throw new Error(`${k} must be a whole number`);
  return Number(v);
};

/** One run (D-cloudrun2): read the ticket once (then it leaves the env), dial home, run, exit. */
async function oneRunMain(): Promise<void> {
  const ticket = need("START_TICKET");
  delete process.env.START_TICKET; // a child (Chrome) never gets it; chrome-launch.ts chromeEnv passes a minimal env anyway
  // As root (the container's first process): become the ordinary user before anything is made or run. One run per container
  // needs no root launcher (no other user's Chrome is here to keep apart), so nothing stays root.
  // shortcut: in one-run mode Chrome runs under the host's own uid (no root launcher, no uid of its own) — upgrade: start Chrome under a second unprivileged uid so a renderer escape cannot read the host process (its link to the app).
  if (process.getuid?.() === 0) dropPrivileges(whole("HOST_UID", 1000), whole("HOST_GID", 1000));
  const one = new OneRun({
    dialUrl: need("DIAL_URL"),
    ticket,
    runId: need("RUN_ID"),
    dist: readDist(process.env.EXT_DIST ?? "./ext-dist", need("EXTENSION_ORIGIN")),
    appOrigin: new URL(need("APP_URL")).origin,
    extOrigin: need("EXTENSION_ORIGIN"),
    egressExtraPorts: extraPortsFromEnv(),
    ...(process.env.ENGINE_URL ? { engineUrl: new URL(process.env.ENGINE_URL).origin } : {}),
    ...(process.env.BROWSER_ALLOW_PRIVATE === "1" ? { allowPrivate: true } : {}),
    ...(process.env.HOST_MAX_MIN ? { maxMs: whole("HOST_MAX_MIN") * 60_000 } : {}),
  });
  process.on("SIGTERM", () => void one.finish("stopped"));
  await one.dial();
  console.log("browser-host: one run, link open");
  const why = await one.done;
  console.log(`browser-host: one run ended (${why})`);
  process.exit(0);
}

async function multiUserMain(): Promise<void> {
  const isRoot = process.getuid?.() === 0;
  const hostUid = isRoot ? whole("HOST_UID") : 0;
  const hostGid = isRoot ? whole("HOST_GID") : 0;
  const secret = takeSecret(); // read once (as root: the file is root-only), then removed from process.env
  const profileRoot = process.env.PROFILE_ROOT ?? "/data/profiles";
  const host = new BrowserHost({
    profileRoot,
    dist: readDist(process.env.EXT_DIST ?? "./ext-dist", need("EXTENSION_ORIGIN")),
    appOrigin: new URL(need("APP_URL")).origin,
    extOrigin: need("EXTENSION_ORIGIN"),
    secret,
    egressExtraPorts: extraPortsFromEnv(), // read once at start from the host's own env; nothing a page or the worker sends can change it
    ...(process.env.ENGINE_URL ? { engineUrl: new URL(process.env.ENGINE_URL).origin } : {}), // dev container: see worker-vm.ts engineRewrite
    ...(process.env.BROWSER_ALLOW_PRIVATE === "1" ? { allowPrivate: true } : {}), // dev only: lets Chrome open 127.0.0.1 pages
  });
  const port = Number(process.env.HOST_PORT ?? 4300);
  const bind = process.env.HOST_BIND ?? "127.0.0.1";
  const server = createControlServer(host);
  await new Promise<void>((res, rej) => (server.once("error", rej), server.listen(port, bind, res)));
  if (isRoot) {
    const proxy = await host.egressProxy(); // the launcher is told its URL once, at fork time
    const launcher = await LauncherClient.start({
      profileRoot,
      chromeBin: process.env.CHROME_BIN ?? "/usr/bin/chromium",
      proxy: proxy.url,
      noSandbox: process.env.CHROME_NO_SANDBOX === "1",
      devtools: process.env.CHROME_DEVTOOLS === "port" ? "port" : "pipe", // pipe = no TCP port at all (default)
      sockDir: process.env.CHROME_SOCK_DIR ?? "/run/finorch-cdp",
      uidBase: whole("CHROME_UID_BASE", 20000),
      uidCount: whole("CHROME_UID_COUNT", 10000),
      hostUid,
      hostGid,
    });
    host.cfg.launcher = launcher;
    dropPrivileges(hostUid, hostGid); // from here on the host is an ordinary user; the launcher is the only root process left
  }
  console.log(`browser-host on ${bind}:${port}${isRoot ? ` as uid ${process.getuid?.()} (launcher: root)` : " (dev: no launcher)"}`);
  host.startSweeper();
  process.on("SIGTERM", () => void host.closeAll().then(() => process.exit(0)));
}

if (process.env.HOST_MODE === "one_run") await oneRunMain();
else await multiUserMain();
