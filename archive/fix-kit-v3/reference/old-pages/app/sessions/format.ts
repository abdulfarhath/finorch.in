/** Readouts for the session pages (lowercase, plan/UI.md §5). India time, as the default session title. */
const TZ = "Asia/Kolkata";

const parts = (d: Date, o: Intl.DateTimeFormatOptions) =>
  Object.fromEntries(new Intl.DateTimeFormat("en-IN", { timeZone: TZ, ...o }).formatToParts(d).map((x) => [x.type, x.value]));

/** "10:42" today, else "21 nov". */
export function whenShort(d: Date, now = new Date()): string {
  const day = (x: Date) => parts(x, { year: "numeric", month: "2-digit", day: "2-digit" });
  const a = day(d), b = day(now);
  if (a.year === b.year && a.month === b.month && a.day === b.day) {
    const t = parts(d, { hour: "2-digit", minute: "2-digit", hour12: false });
    return `${t.hour}:${t.minute}`;
  }
  const p = parts(d, { day: "numeric", month: "short" });
  return `${p.day} ${(p.month ?? "").toLowerCase()}`;
}

/** "320 kb", "1.4 mb". */
export function sizeShort(bytes: number): string {
  if (bytes < 1024) return `${bytes} b`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} kb`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} mb`;
}

/** Same short run number as the right panel (lib/shell-data.ts): last 4 hex of the id. */
export const runNo = (id: string) => id.replace(/-/g, "").slice(-4);

/** "session.bank_ifsc" -> "bank_ifsc" (Session.html field column). */
export const shortName = (name: string) => name.replace(/^(session|file)\./, "");

/** A file name the AI may see, from the user's file name: "PAN card.pdf" -> "file.pan_card". */
export function suggestFileName(fileName: string): string {
  const base = fileName.replace(/\.[A-Za-z0-9]{1,5}$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 50);
  return `file.${/^[a-z]/.test(base) ? base : `f_${base || "upload"}`}`.replace(/_+$/, "");
}
