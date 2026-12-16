/// <reference lib="dom" />
// Building blocks for the cases' tab checks (tab.ts). Every one only READS the tab: URL, title, element text, an
// input's value, a video's state. None clicks, types, scrolls or navigates.
import type { CheckResult, Tab, TabCheck } from "./tab.ts";

const ok = (detail: string): CheckResult => ({ ok: true, detail });
const no = (detail: string): CheckResult => ({ ok: false, detail });
const short = (s: string, n = 80) => s.replace(/\s+/g, " ").trim().slice(0, n);
const path = (tab: Tab) => { try { const u = new URL(tab.url()); return u.pathname + u.search; } catch { return tab.url(); } };

/** Every check must pass; the details are joined. */
export const all = (...checks: TabCheck[]): TabCheck => async (tab, ctx) => {
  const out: string[] = [];
  for (const c of checks) {
    const r = await c(tab, ctx);
    out.push(r.detail);
    if (!r.ok) return no(out.join("; "));
  }
  return ok(out.join("; "));
};

/** Any one check passes. */
export const any = (...checks: TabCheck[]): TabCheck => async (tab, ctx) => {
  const out: string[] = [];
  for (const c of checks) {
    const r = await c(tab, ctx);
    if (r.ok) return r;
    out.push(r.detail);
  }
  return no(out.join(" | "));
};

/** The tab's path + query matches `re`. */
export const urlMatches = (re: RegExp): TabCheck => async (tab) =>
  re.test(path(tab)) ? ok(`url ${short(path(tab))}`) : no(`url ${short(path(tab))} does not match ${re}`);

/** The tab's title matches `re`. */
export const titleMatches = (re: RegExp): TabCheck => async (tab) => {
  const t = await tab.title();
  return re.test(t) ? ok(`title "${short(t)}"`) : no(`title "${short(t)}" does not match ${re}`);
};

/** The first element of `sel` (first that exists, in order) has text matching `re`. */
export const textMatches = (sels: string | string[], re: RegExp, what = "text"): TabCheck => async (tab) => {
  for (const sel of [sels].flat()) {
    const t = await tab.text(sel);
    if (t && re.test(t)) return ok(`${what} "${short(t)}"`);
  }
  const first = await tab.text([sels].flat()[0]!);
  return no(`${what} ${first ? `"${short(first)}"` : "missing"} does not match ${re}`);
};

/** The page's visible text (body) matches `re`. */
export const pageSays = (re: RegExp, what = "page"): TabCheck => textMatches("body", re, what);

/** The input / textarea `sel` holds a value matching `re`. */
export const valueMatches = (sels: string | string[], re: RegExp, what = "field"): TabCheck => async (tab) => {
  for (const sel of [sels].flat()) {
    const v = await tab.value(sel);
    if (v !== null && re.test(v)) return ok(`${what} = "${short(v, 60)}"`);
  }
  return no(`${what} does not hold ${re}`);
};

/** The page's main heading (h1, else the title) matches `re`. */
export const headingMatches = (re: RegExp, sels: string[] = ["h1", "#firstHeading", "main h1"]): TabCheck =>
  any(textMatches(sels, re, "heading"), titleMatches(re));

/** A <video> is on the page, playing (not paused, not ended) and past 0 s. */
export const videoPlaying: TabCheck = async (tab) => {
  const v = await tab.read(() => {
    const el = [...document.querySelectorAll("video")].find((x) => x.currentSrc || x.src) ?? document.querySelector("video");
    return el ? { paused: el.paused, ended: el.ended, t: el.currentTime, ready: el.readyState } : null;
  }, null);
  if (!v) return no("no video element");
  if (v.paused || v.ended) return no(`video ${v.ended ? "ended" : "paused"} at ${v.t.toFixed(1)} s`);
  return v.t > 0 ? ok(`video playing at ${v.t.toFixed(1)} s`) : no("video not started (currentTime 0)");
};

/** The text of an element (or the body) holds the JSON field values (httpbin echo: `"form": {...}`). */
export const echoedForm = (want: Record<string, string>): TabCheck => async (tab) => {
  const body = await tab.text("body");
  const m = body.match(/\{[\s\S]*\}/);
  let form: Record<string, unknown> = {};
  try { form = ((JSON.parse(m?.[0] ?? "{}") as { form?: Record<string, unknown> }).form) ?? {}; } catch { return no("the page is not the JSON echo"); }
  const bad = Object.entries(want).filter(([k, v]) => ![form[k]].flat().some((x) => String(x).trim().toLowerCase() === v.toLowerCase()));
  return bad.length ? no(`echo misses ${bad.map(([k, v]) => `${k}=${v}`).join(", ")} (got ${short(JSON.stringify(form), 120)})`) : ok(`echo has ${Object.keys(want).join(", ")}`);
};

/** FINORCH's answer (not the tab) matches `re`: for read-a-number cases, next to a tab check of the page it read. */
export const answerMatches = (re: RegExp): TabCheck => async (_tab, ctx) =>
  re.test(ctx.answer) ? ok("answer fits") : no(`answer does not match ${re}`);

/** Letters and digits only, lower case: "J.K. Rowling" and "j. k. rowling" read the same; "£51.77" holds "5177". */
const compact = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * The value the tab shows is in FINORCH's answer: the first match of `pick` (its group 1 when it has one) in the text of the first
 * element of `sels` that has one. For "tell me the X" cases whose X can change on the site (a price, a version, a name): the
 * answer is judged on what the page shows now, never on a fixed value. Letters and digits are compared, case and dots ignored.
 */
export const answerSays = (sels: string | string[], pick: RegExp, what = "value"): TabCheck => async (tab, ctx) => {
  for (const sel of [sels].flat()) {
    const m = (await tab.text(sel)).match(pick);
    const v = m ? (m[1] ?? m[0]).replace(/\s+/g, " ").trim() : "";
    if (!compact(v)) continue;
    return compact(ctx.answer).includes(compact(v)) ? ok(`${what} "${short(v, 60)}" on the page; the answer says it`) : no(`${what} "${short(v, 60)}" on the page; the answer does not say it`);
  }
  return no(`no ${what} on the page (${[sels].flat().join(", ")})`);
};
