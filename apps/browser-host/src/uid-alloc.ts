// D-srv-harden: one uid per user. The launcher (root) allocates a uid for each profile name from a fixed range and keeps the
// map in ITS OWN memory only (the host process never sees it). After a restart the map is rebuilt from the owners of the profile
// dirs on disk (`claim`), so a user keeps the same uid and the same files; a second user can never get a uid that already owns a dir.
export interface UidRange {
  base: number;
  count: number;
}

export function checkRange(r: UidRange, forbidden: number[] = []): UidRange {
  const { base, count } = r;
  if (!Number.isInteger(base) || !Number.isInteger(count) || base < 1000 || count < 1 || base + count > 65534) throw new Error("uid range must be whole numbers, base >= 1000 and base + count <= 65534");
  for (const f of forbidden) if (f >= base && f < base + count) throw new Error("uid range must not include the host's own uid or gid");
  return { base, count };
}

export class UidAllocator {
  private readonly byProfile = new Map<string, number>();
  private readonly owner = new Map<number, string>();
  constructor(readonly range: UidRange) {
    checkRange(range);
  }

  has(uid: number): boolean {
    return uid >= this.range.base && uid < this.range.base + this.range.count;
  }

  /** The profile dir `profile` is already owned by `uid` on disk: keep it. Refused (false) when the uid is outside the range or another profile holds it. */
  claim(profile: string, uid: number): boolean {
    if (!this.has(uid)) return false;
    const mine = this.byProfile.get(profile);
    if (mine !== undefined) return mine === uid;
    if (this.owner.has(uid)) return false;
    this.byProfile.set(profile, uid);
    this.owner.set(uid, profile);
    return true;
  }

  /** The uid of this profile if it has one; nothing is allocated. */
  peek(profile: string): number | undefined {
    return this.byProfile.get(profile);
  }

  /** The uid of this profile (the same one every time), or the lowest free one. Throws when the range is used up. */
  uidFor(profile: string): number {
    const have = this.byProfile.get(profile);
    if (have !== undefined) return have;
    for (let uid = this.range.base; uid < this.range.base + this.range.count; uid++) {
      if (!this.owner.has(uid)) {
        this.claim(profile, uid);
        return uid;
      }
    }
    throw new Error("no free browser uid");
  }
}
