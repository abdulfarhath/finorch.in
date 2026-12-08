// D-srv: the browser-host process. Env: BROWSER_HOST_SECRET (>= 16 chars), APP_URL (the engine), EXTENSION_ORIGIN,
// EXT_DIST (built extension, default ./ext-dist), PROFILE_ROOT, HOST_BIND (default 127.0.0.1), HOST_PORT (default 4300).
import { BrowserHost, createControlServer } from "./host.ts";
import { readDist } from "./worker-vm.ts";

const need = (k: string): string => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is not set`);
  return v;
};
const secret = need("BROWSER_HOST_SECRET");
if (secret.length < 16) throw new Error("BROWSER_HOST_SECRET must be at least 16 characters");
const host = new BrowserHost({
  profileRoot: process.env.PROFILE_ROOT ?? "/data/profiles",
  dist: readDist(process.env.EXT_DIST ?? "./ext-dist", need("EXTENSION_ORIGIN")),
  appOrigin: new URL(need("APP_URL")).origin,
  extOrigin: need("EXTENSION_ORIGIN"),
  secret,
});
host.startSweeper();
const server = createControlServer(host);
const port = Number(process.env.HOST_PORT ?? 4300);
server.listen(port, process.env.HOST_BIND ?? "127.0.0.1", () => console.log(`browser-host on ${process.env.HOST_BIND ?? "127.0.0.1"}:${port}`));
process.on("SIGTERM", () => void host.closeAll().then(() => process.exit(0)));
