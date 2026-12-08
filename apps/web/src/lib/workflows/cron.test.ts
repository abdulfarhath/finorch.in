import assert from "node:assert/strict";
import { test } from "node:test";
import { checkCron, CronError, nextDue, parseCron } from "./cron";

const at = (iso: string) => new Date(iso);

test("30 9 * * * is 09:30 India = 04:00 UTC", () => {
  assert.equal(nextDue("30 9 * * *", at("2026-12-08T00:00:00Z")).toISOString(), "2026-12-08T04:00:00.000Z");
  // strictly after: at exactly 04:00 UTC the next one is tomorrow
  assert.equal(nextDue("30 9 * * *", at("2026-12-08T04:00:00Z")).toISOString(), "2026-12-09T04:00:00.000Z");
});

test("the India date is used, not the UTC date (00:10 IST is the day before in UTC)", () => {
  // 2026-12-08 18:40 UTC = 2026-12-09 00:10 IST; "5 0 * * *" next = 2026-12-10 00:05 IST = 2026-12-09 18:35 UTC
  assert.equal(nextDue("5 0 * * *", at("2026-12-08T18:40:00Z")).toISOString(), "2026-12-09T18:35:00.000Z");
});

test("lists, ranges and steps", () => {
  assert.deepEqual([...parseCron("0,15,30 * * * *").minute.values], [0, 15, 30]);
  assert.deepEqual([...parseCron("*/20 * * * *").minute.values], [0, 20, 40]);
  assert.deepEqual([...parseCron("0 9-11 * * *").hour.values], [9, 10, 11]);
  assert.deepEqual([...parseCron("0-30/10 * * * *").minute.values], [0, 10, 20, 30]);
  assert.deepEqual([...parseCron("5/20 * * * *").minute.values], [5, 25, 45]);
});

test("day of week 0 and 7 are Sunday; Monday 10:00 IST", () => {
  assert.deepEqual([...parseCron("0 0 * * 7").dow.values], [0]);
  // 2026-12-08 is a Tuesday: next Monday 10:00 IST = 2026-12-14 04:30 UTC
  assert.equal(nextDue("0 10 * * 1", at("2026-12-08T00:00:00Z")).toISOString(), "2026-12-14T04:30:00.000Z");
});

test("monthly on the 1st at 08:00 IST", () => {
  assert.equal(nextDue("0 8 1 * *", at("2026-12-08T00:00:00Z")).toISOString(), "2027-01-01T02:30:00.000Z");
});

test("day of month and day of week both set: either matches", () => {
  // 15th OR a Friday; from Tue 2026-12-08 the first is Friday 2026-12-11 00:00 IST
  assert.equal(nextDue("0 0 15 * 5", at("2026-12-08T00:00:00Z")).toISOString(), "2026-12-10T18:30:00.000Z");
});

test("29 February is found within 8 years; 30 February never", () => {
  assert.equal(nextDue("0 0 29 2 *", at("2026-12-08T00:00:00Z")).toISOString(), "2028-02-28T18:30:00.000Z");
  assert.throws(() => nextDue("0 0 30 2 *", new Date(0)), CronError);
});

test("bad lines are refused with a plain sentence", () => {
  for (const bad of ["", "* * * *", "* * * * * *", "60 * * * *", "* 24 * * *", "* * 0 * *", "* * * 13 *", "* * * * 8", "a * * * *",
    "5-1 * * * *", "*/0 * * * *", "1,,2 * * * *", "MON * * * *", "@daily", "1/2/3 * * * *", "- * * * *", "1- * * * *"]) {
    const r = checkCron(bad);
    assert.equal(r.ok, false, bad);
  }
  assert.deepEqual(checkCron("30 9 * * *"), { ok: true });
});

test("a day field that starts with a star (also */n) is a star for the OR rule (L5, Vixie)", () => {
  // 2026-12-08 is a Tuesday. `0 0 */2 * 1`: odd days of the month AND Monday (not "odd days OR Mondays").
  // Mondays: Dec 14 (even), Dec 21 (odd) -> Dec 21 00:00 IST = Dec 20 18:30 UTC.
  assert.equal(nextDue("0 0 */2 * 1", at("2026-12-08T00:00:00Z")).toISOString(), "2026-12-20T18:30:00.000Z");
  // A restricted pair still means OR: day 15 OR Monday (Dec 14 is the first Monday = Dec 13 18:30 UTC).
  assert.equal(nextDue("0 0 15 * 1", at("2026-12-08T00:00:00Z")).toISOString(), "2026-12-13T18:30:00.000Z");
  assert.equal(parseCron("0 0 */2 * 1").dom.star, true);
  assert.equal(parseCron("0 0 1-5 * 1").dom.star, false);
});
