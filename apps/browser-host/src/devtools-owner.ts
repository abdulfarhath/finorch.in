// D-srv-harden: before the host connects to a DevTools port it checks WHO listens there. Chrome writes the port into a file in
// the user's profile dir; a compromised Chrome of user A could write the port of user B's Chrome into its own file. The
// kernel's socket table (/proc/net/tcp, readable by every uid) says which uid owns the listening socket, so the check does not
// trust the file: the socket must be a LISTEN on 127.0.0.1:port owned by exactly the uid the launcher started that Chrome as.
import { readFileSync } from "node:fs";

export interface TcpListener {
  ip: string;
  port: number;
  uid: number;
}

const ipv4 = (hex: string): string => (hex.match(/../g) ?? []).reverse().map((h) => parseInt(h, 16)).join(".");

/** The LISTEN sockets of a /proc/net/tcp text (IPv4; addresses are little-endian hex). */
export function tcpListeners(text: string): TcpListener[] {
  const out: TcpListener[] = [];
  for (const line of text.split("\n").slice(1)) {
    const f = line.trim().split(/\s+/);
    if (f.length < 8 || f[3] !== "0A") continue; // 0A = LISTEN
    const [addr, port] = (f[1] ?? "").split(":");
    if (!addr || addr.length !== 8 || !port) continue;
    const uid = Number(f[7]);
    if (!Number.isInteger(uid)) continue;
    out.push({ ip: ipv4(addr), port: parseInt(port, 16), uid });
  }
  return out;
}

/** Throws unless exactly one LISTEN socket is on 127.0.0.1:port, and nothing else listens on that port, and it belongs to `uid`. */
export function checkDevtoolsOwner(port: number, uid: number, read: () => string = () => readFileSync("/proc/net/tcp", "utf8")): void {
  const on = tcpListeners(read()).filter((l) => l.port === port);
  if (on.length !== 1) throw new Error("devtools port is not a single listener");
  const l = on[0]!;
  if (l.ip !== "127.0.0.1") throw new Error("devtools port is not bound to 127.0.0.1");
  if (l.uid !== uid) throw new Error("devtools port belongs to another uid");
}
