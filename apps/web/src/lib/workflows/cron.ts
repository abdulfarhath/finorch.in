/**
 * #5 WORKFLOWS (D-wf1): a 5-field cron line (minute hour day-of-month month day-of-week) read in Asia/Kolkata, which is
 * a fixed +05:30 (India has no daylight saving), so the math is plain arithmetic: no time-zone library, no new
 * dependency. Numbers, a star, lists (`1,15`), ranges (`1-5`) and steps (a star with `/10`, `0-30/10`, `5/15`);
 * day-of-week 0-7 (0 and 7 are Sunday). Names (MON, JAN) and `@daily` shortcuts are refused: the editor writes numbers.
 * As in Vixie cron, when BOTH day-of-month and day-of-week are restricted a day matches if EITHER does; a field that
 * starts with a star (a star alone, or a star with a step) is not "restricted", so then BOTH must match.
 * Pure (no DB, no `@/` imports) so root `tsx --test` runs it.
 */
export class CronError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CronError";
  }
}

/** India Standard Time: UTC+05:30, all year. */
export const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
/** The furthest ahead a due time is searched (covers 29 February). */
const HORIZON_DAYS = 366 * 8;

interface Field { values: Set<number>; star: boolean }
export interface Cron { minute: Field; hour: Field; dom: Field; month: Field; dow: Field }

const RANGES = [["minute", 0, 59], ["hour", 0, 23], ["day of month", 1, 31], ["month", 1, 12], ["day of week", 0, 7]] as const;

const num = (s: string, what: string): number => {
  if (!/^\d{1,2}$/.test(s)) throw new CronError(`The ${what} field has "${s.slice(0, 12)}", which is not a number.`);
  return Number(s);
};

function parseField(src: string, [what, lo, hi]: (typeof RANGES)[number]): Field {
  const values = new Set<number>();
  const star = src.startsWith("*"); // Vixie cron: a field that STARTS with a star (also `*/2`) counts as a star for the day OR rule
  for (const part of src.split(",")) {
    if (!part) throw new CronError(`The ${what} field has an empty item.`);
    const [range, stepText, ...extra] = part.split("/");
    if (extra.length) throw new CronError(`The ${what} field has a bad step.`);
    const step = stepText === undefined ? 1 : num(stepText, what);
    if (step < 1) throw new CronError(`The ${what} step must be 1 or more.`);
    let from: number;
    let to: number;
    if (range === "*") {
      from = lo;
      to = what === "day of week" ? 6 : hi;
    } else if (range!.includes("-")) {
      const [a, b, ...more] = range!.split("-");
      if (more.length || a === undefined || b === undefined) throw new CronError(`The ${what} field has a bad range.`);
      from = num(a, what);
      to = num(b, what);
      if (from > to) throw new CronError(`The ${what} range goes backwards.`);
    } else {
      from = num(range!, what);
      to = stepText === undefined ? from : hi; // "5/15" = from 5 to the end, every 15
    }
    if (from < lo || to > hi) throw new CronError(`The ${what} must be from ${lo} to ${hi}.`);
    for (let v = from; v <= to; v += step) values.add(what === "day of week" && v === 7 ? 0 : v);
  }
  return { values, star };
}

/** Parses a cron line, or throws CronError with a plain sentence (shown in the editor). */
export function parseCron(line: string): Cron {
  const parts = line.trim().split(/\s+/);
  if (parts.length !== 5) throw new CronError("A schedule has 5 parts: minute, hour, day of month, month, day of week.");
  const [minute, hour, dom, month, dow] = parts.map((p, i) => parseField(p, RANGES[i]!)) as [Field, Field, Field, Field, Field];
  return { minute, hour, dom, month, dow };
}

const sorted = (f: Field) => [...f.values].sort((a, b) => a - b);

/**
 * The first time STRICTLY after `after` that the line fires, read in Asia/Kolkata. Throws CronError when it never
 * fires within 8 years (for example the 30th of February).
 */
export function nextDue(cron: string | Cron, after: Date): Date {
  const c = typeof cron === "string" ? parseCron(cron) : cron;
  const minutes = sorted(c.minute);
  const hours = sorted(c.hour);
  // IST wall clock as a UTC date: its getUTC* parts are the Kolkata clock.
  const start = Math.floor((after.getTime() + IST_OFFSET_MS) / 60_000) * 60_000 + 60_000;
  const day0 = Math.floor(start / DAY_MS) * DAY_MS;
  for (let d = 0; d < HORIZON_DAYS; d++) {
    const day = day0 + d * DAY_MS;
    const date = new Date(day);
    if (!c.month.values.has(date.getUTCMonth() + 1)) continue;
    const domOk = c.dom.values.has(date.getUTCDate());
    const dowOk = c.dow.values.has(date.getUTCDay());
    const dayOk = c.dom.star || c.dow.star ? domOk && dowOk : domOk || dowOk;
    if (!dayOk) continue;
    for (const h of hours) {
      for (const m of minutes) {
        const t = day + (h * 60 + m) * 60_000;
        if (t >= start) return new Date(t - IST_OFFSET_MS);
      }
    }
  }
  throw new CronError("This schedule never comes up.");
}

/** For the editor and the API: is this a schedule we can run? */
// shortcut: no minimum schedule interval (`* * * * *` is allowed) — upgrade: refuse schedules more often than a set minimum (e.g. 15 minutes)
export function checkCron(line: string): { ok: true } | { ok: false; error: string } {
  try {
    nextDue(line, new Date(0));
    return { ok: true };
  } catch (e) {
    if (e instanceof CronError) return { ok: false, error: e.message };
    throw e;
  }
}
