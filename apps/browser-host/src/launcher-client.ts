// D-srv-harden: the host's side of the launcher: fork it (still as root), then talk to it over the IPC channel.
import { type ChildProcess, fork } from "node:child_process";
import { lstatSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkDevtoolsOwner } from "./devtools-owner.ts";
import type { DownloadFiles } from "./downloads.ts";
import type { LauncherConfig, LauncherReply } from "./launcher.ts";

export type ChromeEndpoint = { uid: number } & ({ sock: string; port?: undefined; path?: undefined } | { port: number; path: string; sock?: undefined });

/** What the host checks of the launcher's answer before it connects: a socket that is a socket owned by the host's uid, or (port mode) a port whose LISTEN socket belongs to the uid the launcher used. */
export function checkEndpoint(r: { uid?: number; sock?: string; port?: number; path?: string }, hostUid: number, tcp?: () => string): ChromeEndpoint {
  if (typeof r.uid !== "number" || r.uid < 1) throw new Error("bad launcher answer");
  if (typeof r.sock === "string") {
    const st = lstatSync(r.sock);
    if (!st.isSocket() || st.uid !== hostUid) throw new Error("devtools socket is not ours");
    return { sock: r.sock, uid: r.uid };
  }
  if (typeof r.port !== "number" || typeof r.path !== "string") throw new Error("bad launcher answer");
  checkDevtoolsOwner(r.port, r.uid, tcp);
  return { port: r.port, path: r.path, uid: r.uid };
}

type Pending = { resolve: (r: LauncherReply) => void; timer: NodeJS.Timeout };

export class LauncherClient {
  private id = 0;
  private readonly pending = new Map<number, Pending>();
  private constructor(private readonly child: ChildProcess, private readonly hostUid: number) {
    child.on("message", (m) => {
      const r = m as LauncherReply;
      const p = typeof r?.id === "number" ? this.pending.get(r.id) : undefined;
      if (!p) return;
      this.pending.delete(r.id);
      clearTimeout(p.timer);
      p.resolve(r);
    });
    const fail = () => {
      for (const [id, p] of this.pending) {
        clearTimeout(p.timer);
        p.resolve({ id, ok: false, error: "launcher_gone" });
      }
      this.pending.clear();
    };
    child.on("exit", fail);
    child.on("error", fail);
  }

  /** Fork the launcher with `cfg` (needs root to be of any use). Resolves when it says `ready`. */
  static async start(cfg: LauncherConfig, entry = fileURLToPath(new URL("./launcher-main.ts", import.meta.url))): Promise<LauncherClient> {
    const child = fork(entry, [], {
      execArgv: process.execArgv, // the same loader (tsx) as the host
      serialization: "advanced", // download bytes travel as Buffers
      env: { PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin", LAUNCHER_CONFIG: JSON.stringify(cfg) }, // nothing else of the host's environment
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
    await new Promise<void>((res, rej) => {
      const t = setTimeout(() => rej(new Error("the launcher did not start")), 30_000);
      child.once("message", (m) => ((m as { t?: string }).t === "ready" ? (clearTimeout(t), res()) : rej(new Error("bad launcher hello"))));
      child.once("exit", () => rej(new Error("the launcher exited at start")));
    });
    return new LauncherClient(child, cfg.hostUid);
  }

  private call(m: Record<string, unknown>, ms = 60_000): Promise<LauncherReply> {
    const id = ++this.id;
    return new Promise((resolve) => {
      const timer = setTimeout(() => (this.pending.delete(id), resolve({ id, ok: false, error: "launcher_timeout" })), ms);
      this.pending.set(id, { resolve, timer });
      if (!this.child.connected || !this.child.send({ id, ...m })) {
        this.pending.delete(id);
        clearTimeout(timer);
        resolve({ id, ok: false, error: "launcher_gone" });
      }
    });
  }

  private async ok(m: Record<string, unknown>): Promise<Extract<LauncherReply, { ok: true }>> {
    const r = await this.call(m);
    if (!r.ok) throw new Error(r.error);
    return r;
  }

  /** Start the user's Chrome. The host does not trust the answer blindly: the DevTools socket must be owned by the uid the launcher says it used. */
  async launch(userId: string): Promise<ChromeEndpoint> {
    return checkEndpoint(await this.ok({ t: "launch", userId }), this.hostUid);
  }

  async kill(userId: string): Promise<void> {
    await this.call({ t: "kill", userId });
  }

  downloads(userId: string): DownloadFiles {
    return {
      prepare: async () => void (await this.ok({ t: "dl-prepare", userId })),
      read: async (guid, max) => (await this.ok({ t: "dl-read", userId, guid, max })).bytes,
      wipe: async (guid) => void (await this.ok({ t: "dl-wipe", userId, guid })),
      list: async () => (await this.ok({ t: "dl-list", userId })).names ?? [],
    };
  }

  close(): void {
    this.child.disconnect();
  }
}
