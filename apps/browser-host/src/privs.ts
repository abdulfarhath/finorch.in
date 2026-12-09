// D-srv-harden: the host starts as root only to read the secret file, bind its port, start the egress proxy and fork the
// launcher. Then it becomes an unprivileged user for good, and proves it cannot go back.
export interface PrivOps {
  getuid(): number;
  geteuid(): number;
  getgid(): number;
  setgroups(g: number[]): void;
  setgid(g: number): void;
  setuid(u: number): void;
}

export function dropPrivileges(uid: number, gid: number, ops: PrivOps = process as unknown as PrivOps): void {
  if (!Number.isInteger(uid) || !Number.isInteger(gid) || uid < 1 || gid < 1) throw new Error("HOST_UID / HOST_GID must be whole numbers above 0");
  ops.setgroups([]); // before setgid: root's supplementary groups must not survive
  ops.setgid(gid);
  ops.setuid(uid);
  if (ops.getuid() !== uid || ops.geteuid() !== uid || ops.getgid() !== gid) throw new Error("privilege drop did not take effect");
  let back = false;
  try {
    ops.setuid(0);
    back = true;
  } catch {
    /* expected: an unprivileged process cannot become root again */
  }
  if (back) throw new Error("privilege drop is reversible");
}
