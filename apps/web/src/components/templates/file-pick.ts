/**
 * Missing-data card: "or pick a kept file" (feature #8, D-dl-pick-1). Pure helpers; the card loads
 * GET /api/stored-files (metadata only, never bytes or a blob key) and POSTs /api/runs/:id/pick-file.
 */
export type KeptFile = { id: string; name: string; type: string; size: number; at: string; slot?: string };

export const PICK_MAX = 20;
const SLOT_RE = /^file\.[a-z0-9_]{1,60}$/;

/** The slot a file item names (`file.gstr2b`), or null when the key is not a file slot (no picker then). */
export const slotOfKey = (key: string): string | null => (SLOT_RE.test(key) ? key : null);

/**
 * Files of the asked `slot` first (newest first), then the other kept files (newest first), at most PICK_MAX; rows
 * without an id or a name are dropped (the server list is trusted only so far).
 */
export function pickableFiles(rows: unknown, slot?: string): KeptFile[] {
  if (!Array.isArray(rows)) return [];
  const out: KeptFile[] = [];
  for (const r of rows) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    if (typeof o.id !== "string" || typeof o.name !== "string" || typeof o.at !== "string") continue;
    out.push({ id: o.id, name: o.name, type: typeof o.type === "string" ? o.type : "", size: typeof o.size === "number" ? o.size : 0, at: o.at, ...(typeof o.slot === "string" ? { slot: o.slot } : {}) });
  }
  const mine = (f: KeptFile) => (slot !== undefined && f.slot === slot ? 0 : 1);
  return out.sort((a, b) => mine(a) - mine(b) || b.at.localeCompare(a.at)).slice(0, PICK_MAX);
}

/** One option line: "name, pdf, 8 Dec". */
export function pickLabel(f: KeptFile): string {
  const d = new Date(f.at);
  const day = Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
  return [f.name, f.type, day].filter(Boolean).join(", ");
}
