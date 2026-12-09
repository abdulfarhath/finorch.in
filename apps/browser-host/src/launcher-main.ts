// D-srv-harden: entry of the root launcher process (forked by launcher-client.ts). Config arrives in the LAUNCHER_CONFIG env
// variable at fork time, once; after that the only input is the IPC channel to the host, parsed by zLauncherMsg.
import { Launcher, type LauncherConfig } from "./launcher.ts";

const cfg = JSON.parse(process.env.LAUNCHER_CONFIG ?? "null") as LauncherConfig | null;
delete process.env.LAUNCHER_CONFIG;
if (!cfg || !process.send) throw new Error("the launcher needs its config and an IPC channel to the host");
process.umask(0o077); // nothing the launcher creates (sockets, dirs) is open to others even for an instant; modes are set on purpose
const launcher = new Launcher(cfg);
process.on("message", (m) => {
  void launcher.handle(m).then((r) => process.send?.(r));
});
// The host is gone (crash, exit): no Chrome may outlive it.
process.on("disconnect", () => {
  launcher.killAll();
  process.exit(0);
});
process.on("SIGTERM", () => {
  launcher.killAll();
  process.exit(0);
});
process.send({ t: "ready" });
