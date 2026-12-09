// D-srv: the browser-host process. Env: BROWSER_HOST_SECRET (>= 16 chars), APP_URL (the engine), EXTENSION_ORIGIN,
// EXT_DIST (built extension, default ./ext-dist), PROFILE_ROOT, HOST_BIND (default 127.0.0.1), HOST_PORT (default 4300).
import { extraPortsFromEnv } from "./egress-proxy.ts";
import { BrowserHost, createControlServer, takeSecret } from "./host.ts";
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
const secret = takeSecret(); // read once, then removed from process.env (Chrome never gets it either: chrome-launch.ts chromeEnv)
const host = new BrowserHost({
  profileRoot: process.env.PROFILE_ROOT ?? "/data/profiles",
  dist: readDist(process.env.EXT_DIST ?? "./ext-dist", need("EXTENSION_ORIGIN")),
  appOrigin: new URL(need("APP_URL")).origin,
  extOrigin: need("EXTENSION_ORIGIN"),
  secret,
  egressExtraPorts: extraPortsFromEnv(), // read once at start from the host's own env; nothing a page or the worker sends can change it
  ...(process.env.ENGINE_URL ? { engineUrl: new URL(process.env.ENGINE_URL).origin } : {}), // dev container: see worker-vm.ts engineRewrite
  ...(process.env.BROWSER_ALLOW_PRIVATE === "1" ? { allowPrivate: true } : {}), // dev only: lets Chrome open 127.0.0.1 pages
});
host.startSweeper();
const server = createControlServer(host);
const port = Number(process.env.HOST_PORT ?? 4300);
server.listen(port, process.env.HOST_BIND ?? "127.0.0.1", () => console.log(`browser-host on ${process.env.HOST_BIND ?? "127.0.0.1"}:${port}`));
process.on("SIGTERM", () => void host.closeAll().then(() => process.exit(0)));
