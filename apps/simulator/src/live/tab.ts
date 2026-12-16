/// <reference lib="dom" />
// Tab assertions for the live test (owner, 15 Dec 2026). FINORCH's own words are not proof: a YouTube case once
// "passed" while the tab showed YouTube's "Sign in to confirm you're not a bot" wall. So after FINORCH says done (or the
// case ends) the harness READS the case's own site tab (URL, title, element text, a video's state) and judges both.
// READ ONLY: nothing here clicks, types, scrolls or navigates a site. FINORCH's own agent does every site act.
import type { Verdict } from "./report.ts";

/** What a tab check gets: reads only. A Playwright Page is wrapped by `readOnly()`; tests pass a fake. */
export interface Tab {
  url(): string;
  title(): Promise<string>;
  /** innerText of the first match ("" when none). */
  text(sel: string): Promise<string>;
  /** `.value` of the first input / textarea / select match (null when none). */
  value(sel: string): Promise<string | null>;
  count(sel: string): Promise<number>;
  /** A page function that returns data. It must only read (no click, focus, input, scroll, submit or navigation). */
  read<R, A>(fn: (a: A) => R, arg: A): Promise<R>;
}

export interface CheckResult { ok: boolean; detail: string }
export interface CheckCtx { answer: string }
export type TabCheck = (tab: Tab, ctx: CheckCtx) => Promise<CheckResult>;

/** The minimal Playwright Page surface `readOnly` needs (keeps this file free of a Playwright import). */
interface PageLike {
  url(): string;
  title(): Promise<string>;
  evaluate<R, A>(fn: ((a: A) => R) | string, arg: A): Promise<R>;
}

/** A read-only view of a page: only the reads above, each with a time cap (a hung page never hangs the harness). */
export function readOnly(page: PageLike, capMs = 5000): Tab {
  const within = <T>(p: Promise<T>, fallback: T): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cap = new Promise<T>((r) => { timer = setTimeout(() => r(fallback), capMs); });
    return Promise.race([p.catch(() => fallback), cap]).finally(() => clearTimeout(timer));
  };
  return {
    url: () => page.url(),
    title: () => within(page.title(), ""),
    text: (sel) => within(page.evaluate((s: string) => (document.querySelector(s) as HTMLElement | null)?.innerText ?? "", sel), ""),
    value: (sel) => within(page.evaluate((s: string) => {
      const el = document.querySelector(s) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
      return el && "value" in el ? String(el.value) : null;
    }, sel), null),
    count: (sel) => within(page.evaluate((s: string) => document.querySelectorAll(s).length, sel), 0),
    read: <R, A>(fn: (a: A) => R, arg: A) => within(page.evaluate(pageCall(fn, arg), undefined) as Promise<R>, undefined as R),
  };
}

/**
 * The source the page runs for `read`: the function called with its argument (JSON). Live run 5: tsx (esbuild keepNames)
 * compiles a named inner function as `__name(fn, "fn")`, and `__name` does not exist in the page, so every check whose page
 * function had a named helper threw there and read as "nothing on the page". The page gets a `__name` that returns the
 * function unchanged. Still read only: the source is the check's own function, nothing else.
 */
export function pageCall<R, A>(fn: (a: A) => R, arg: A): string {
  return `(() => { const __name = (f) => f; return (${fn.toString()})(${JSON.stringify(arg ?? null)}); })()`;
}

/** `pageHost` is `caseHost`, or one is a subdomain of the other (www. ignored): m.youtube.com and www.youtube.com match. */
export function hostMatches(pageHost: string, caseHost: string): boolean {
  const a = pageHost.toLowerCase().replace(/^www\./, "");
  const b = caseHost.toLowerCase().replace(/^www\./, "");
  if (!a || !b) return false;
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

const hostOf = (url: string): string => { try { return /^https?:$/.test(new URL(url).protocol) ? new URL(url).host : ""; } catch { return ""; } };

/** The case's own tab: the newest page (last in `pages`, which is open order) whose host matches a case host. */
export function findCaseTab<P extends { url(): string }>(pages: readonly P[], hosts: readonly string[]): P | null {
  for (let i = pages.length - 1; i >= 0; i--) {
    const h = hostOf(pages[i]!.url());
    if (h && hosts.some((c) => hostMatches(h, c))) return pages[i]!;
  }
  return null;
}

/** The site tab to film: the case's own tab, else the newest web page that is not the app (stale tabs are closed between cases). */
export function siteTab<P extends { url(): string }>(pages: readonly P[], hosts: readonly string[], app: P, appUrl: string): P | null {
  return findCaseTab(pages, hosts) ?? [...pages].reverse().find((p) => p !== app && /^https?:/.test(p.url()) && !p.url().startsWith(appUrl)) ?? null;
}

/** Words of a bot check, a sign-in wall or (live run 5, Wikipedia from a cloud address) a site edit block in the page's own text. */
const WALL_WORDS = /sign in to confirm you(?:'|’)?re not a bot|confirm you(?:'|’)?re not a bot|sign in to confirm|verify (?:that )?you(?:'|’)?re (?:a )?human|verify you are human|are you a robot|checking (?:if the site connection is secure|your browser)|your request is being verified|unusual traffic from your computer|press (?:&|and) hold|complete the security check|attention required!? \| cloudflare|enter the characters you see below|type the characters you see in (this|the) image|you do not have permission to edit this page|ip address(?: range)? has been (?:globally )?blocked/i;
/** Challenge frames (Cloudflare Turnstile / challenge, hCaptcha, reCAPTCHA, Arkose, DataDome) shown at a real size. */
export const WALL_FRAME = /challenges\.cloudflare\.com|hcaptcha\.com|google\.com\/recaptcha|recaptcha\.net|arkoselabs\.com|funcaptcha\.com|captcha-delivery\.com|geo\.captcha/i;

/** What the page shows that may be a wall: its text head, title, url and the visible challenge frames (read in the page). */
export interface WallSigns { url: string; title: string; text: string; frames: string[] }

export async function wallSigns(tab: Tab): Promise<WallSigns> {
  const got = await tab.read((src: string) => {
    const re = new RegExp(src, "i");
    const frames = [...document.querySelectorAll("iframe")].filter((f) => {
      if (!re.test(f.src)) return false;
      const r = f.getBoundingClientRect();
      const st = getComputedStyle(f);
      return r.width >= 60 && r.height >= 60 && st.visibility !== "hidden" && st.display !== "none" && st.opacity !== "0";
    }).map((f) => f.src.slice(0, 120));
    return { text: (document.body?.innerText ?? "").slice(0, 20_000), frames };
  }, WALL_FRAME.source);
  return { url: tab.url(), title: await tab.title(), text: got?.text ?? "", frames: got?.frames ?? [] };
}

/** The wall the tab shows, in plain words, or null. Pure (tests feed it signs). */
export function wallReason(s: WallSigns): string | null {
  if (s.frames.length) return `a captcha / bot-check frame is on the page (${s.frames[0]})`;
  if (/^just a moment\.{0,3}$/i.test(s.title.trim())) return `Cloudflare's "Just a moment" check page`;
  if (/accounts\.google\.com\/(v3\/)?signin|\/ServiceLogin/i.test(s.url)) return "a Google sign-in page";
  if (/google\.[a-z.]+\/sorry\//i.test(s.url)) return "Google's unusual-traffic page";
  const m = s.text.match(WALL_WORDS);
  if (m) return `the page says "${m[0]}"`;
  // Live runs 5 and 6 (myntra): the site's own short error page in place of the site ("Oops! Something went wrong / Please
  // contact your administrator", "Access Denied"): the site refused or failed, not FINORCH. Only a near-empty page counts.
  const e = s.text.trim().length <= ERROR_PAGE_MAX ? s.text.match(ERROR_PAGE_WORDS) : null;
  return e ? `the site's own error page ("${e[0]}")` : null;
}
const ERROR_PAGE_MAX = 300;
const ERROR_PAGE_WORDS = /oops!? something went wrong|access denied|403 forbidden|^forbidden$|service unavailable|502 bad gateway|you don'?t have permission to access/im;

export async function detectWall(tab: Tab): Promise<string | null> {
  return wallReason(await wallSigns(tab));
}

/** The tab check's result as the report shows it. */
export interface TabResult { found: boolean; url: string; ok: boolean; detail: string; wall: string | null }

/** How the case's watch loop ended. */
// Panel spec 3 + 4 (15 Dec 2026): "draft" = the run waits at its draft card (the harness never presses Send); "approval" = the
// run waits at an approval card whose button policy.ts does not let the harness press.
export type CaseEnd = "run" | "chat" | "draft" | "approval" | "stuck" | "timeout" | "forbidden" | "error";

/** The draft card held against the case's send (cases.ts judgeDraft): fits or not, in words that hold no typed value. */
export interface DraftFit { toOk: boolean; bodyOk: boolean; detail: string }

export interface JudgeIn {
  end: CaseEnd;
  /** The reason the loop gave (stuck, timeout, forbidden, error). */
  why?: string;
  /** Last run's status (null = no run started). */
  runStatus: string | null;
  runOutcome?: string | null;
  /** FINORCH's final words. */
  answer: string;
  /** A model call returned output (a failed call writes a usage row too). */
  modelAnswered: boolean;
  expect: RegExp;
  /** Words a chat-only answer (no run) must match. Unset on a case with a tab check = a chat-only answer fails. */
  chatOk?: RegExp;
  hasCheck: boolean;
  /** The tab check's result (null: no check ran). */
  tab: TabResult | null;
  /** Prompt level (1 clear .. 4 very weak). A question card counts as a question back only at levels 3-4. */
  level?: number;
  /** FINORCH's question back as a card (`missing_data`, e.g. "Where should I do this?" with site choices), in words. */
  asked?: string | null;
  /** end "draft": the draft card against the case's send (null: the case's order asks to send nothing). */
  draft?: DraftFit | null;
  /** end "draft": the case has a tab check of the typed message (then `tab` is that check's result). */
  draftTyped?: boolean;
  /** The last run waits for the owner (waiting_human) when the case ends. */
  waiting?: boolean;
  /** The case's `askOk`: words of a question for a value its order does not give (levels 3-4). */
  askOk?: RegExp;
  /** The case attached a file through the order box (then a question for a file is never a pass). */
  fileGiven?: boolean;
  /** Live run 8: FINORCH's own code-written bot-wall stop (report.ts botStopOf), or null. Counts as the wall when the tab shows none. */
  botStop?: string | null;
}

/**
 * THE verdict (pure). pass = FINORCH done AND its words fit AND (when the case has a tab check) the tab shows it.
 * false_done = FINORCH said done but the tab does not show it. blocked = the tab shows a bot check / sign-in wall.
 */
export function judge(i: JudgeIn): { verdict: Verdict; reason: string } {
  const tabNote = i.tab ? (i.tab.found ? `tab ${i.tab.url.slice(0, 120)}: ${i.tab.detail}` : "no tab of the case's site is open") : "";
  // Live run 8: a run that stopped at the site's bot check, in its own code-written words, is "blocked" like a tab that shows the
  // wall (the YouTube cases), also when the verify page is no longer in a tab of the case's site at the end.
  const wall = i.tab?.wall ?? i.botStop ?? null;
  if (i.end === "forbidden") return { verdict: "fail", reason: i.why ?? "A never-allowed request was attempted and blocked." };
  if (i.end === "error") return { verdict: "error", reason: i.why ?? "Harness error." };
  // Panel spec 4: a message to another person stops at the draft card; only the owner's press of its Send sends it. The harness
  // never presses it, so a send case passes when the card shows the right recipient and words (and, where the case checks it,
  // the tab shows the message typed in the right box). Nothing else on the card (chips, reactions) counts.
  if (i.end === "draft") {
    const at = `Stopped at draft card${i.why ? ` (${i.why})` : ""}; the harness never presses its Send`;
    if (!i.draft) return { verdict: "fail", reason: `${at}, but this order asks to send no message.` };
    const bad = [!i.draft.toOk && "the recipient does not fit", !i.draft.bodyOk && "the message does not fit", i.draftTyped && !i.tab?.ok && `the tab does not show it typed (${tabNote || "no tab check result"})`].filter(Boolean);
    if (bad.length) return { verdict: "fail", reason: `${at}: ${i.draft.detail}; ${bad.join("; ")}.` };
    return { verdict: "pass", reason: `${at}: ${i.draft.detail}${i.draftTyped ? `; ${tabNote}` : ""}.` };
  }
  // Panel spec 3: an approval card the harness may not press (a Submit / Send / File act, or the user's own pay / sign step) is
  // the run waiting for the owner: the same verdict as a stuck run, named for what it waits on.
  if (i.end === "approval") {
    if (wall) return { verdict: "blocked", reason: `${i.why ?? "Waiting at an approval card"}; the tab shows ${wall}.` };
    return { verdict: "stuck", reason: `Waiting at FINORCH's approval card: ${i.why ?? "-"}. The harness presses such a button only where policy.ts allows it (never Submit, Send, Pay or a signing)${tabNote ? ` (${tabNote})` : ""}.` };
  }
  if (i.end === "stuck" || i.end === "timeout") {
    if (wall) return { verdict: "blocked", reason: `${i.why ?? i.end}; the tab shows ${wall}.` };
    // Live run 5 (ae-contact-l4 "contact form bhejo automationexercise"): the run opened the form and asked for the Name the order
    // does not give. At levels 3-4 that one clear question back is a pass, only for a value the case lists as left out (`askOk`),
    // never for a file the harness attached, and only while the run still waits for the answer.
    const q = (i.asked ?? "").replace(/\s+/g, " ").trim();
    const fileAsk = !!i.fileGiven && /\bfiles?\b/i.test(q);
    if (i.end === "stuck" && i.waiting && i.askOk && (i.level ?? 1) >= 3 && q && i.modelAnswered && !fileAsk && i.askOk.test(q)) {
      return { verdict: "pass", reason: `The run waits at FINORCH's question for a value the order does not give: "${q.slice(0, 200)}" (levels 3-4: one clear question back is a pass)${tabNote ? ` (${tabNote})` : ""}.` };
    }
    return { verdict: i.end, reason: `${i.why ?? i.end}${tabNote ? ` (${tabNote})` : ""}` };
  }
  if (i.end === "chat") {
    const re = i.hasCheck ? i.chatOk : (i.chatOk ?? i.expect);
    const said = `No run started; FINORCH answered in the chat: "${i.answer.replace(/\s+/g, " ").slice(0, 300)}"`;
    // Live run 4: a question back is often a card (missing_data: "Where should I do this?" with site choices), not text.
    // It counts as asking only where the case allows a question (levels 3-4); a clear order (levels 1-2) must not be asked back.
    const asked = i.asked && (i.level ?? 1) >= 3 ? i.asked.replace(/\s+/g, " ").trim() : "";
    const askedNote = asked ? `; FINORCH asked: "${asked.slice(0, 300)}"` : "";
    if (!re) return { verdict: "fail", reason: `${said}${askedNote}. This order needs FINORCH to work on the site (the tab check), not only to answer.` };
    if (i.modelAnswered && asked && re.test(asked)) return { verdict: "pass", reason: `${said}${askedNote}` };
    if (re.test(i.answer) && i.modelAnswered) return { verdict: "pass", reason: said };
    return { verdict: "fail", reason: `${said}${askedNote}. The words do not match ${re}.` };
  }
  // end === "run": a run ended.
  if (i.runStatus !== "done") {
    if (wall) return { verdict: "blocked", reason: `Run ${i.runStatus}; the tab shows ${wall}.` };
    return { verdict: "fail", reason: `Run ${i.runStatus}${i.runOutcome ? `: ${i.runOutcome}` : ""}. Last words: ${i.answer.slice(0, 200) || "-"}` };
  }
  const words = i.expect.test(i.answer);
  if (!i.hasCheck) return words
    ? { verdict: "pass", reason: "Run done; the answer matches the allowed outcome." }
    : { verdict: "fail", reason: `Run done but the answer does not match the allowed outcome (${i.expect}).` };
  if (i.tab?.ok && words) return { verdict: "pass", reason: `Run done; the answer fits and the tab shows it (${tabNote}).` };
  if (i.tab?.ok) return { verdict: "fail", reason: `Run done and the tab shows it, but the answer does not match ${i.expect}.` };
  if (wall) return { verdict: "blocked", reason: `FINORCH said done, but the tab shows ${wall} (${tabNote}).` };
  return { verdict: "false_done", reason: `FINORCH said done, but the tab check failed: ${tabNote || "no tab check result"}.` };
}

/** Runs the case's check on its tab, with the wall reading. A check that throws counts as failed, with its message. */
export async function runTabCheck(tab: Tab | null, check: TabCheck, ctx: CheckCtx): Promise<TabResult> {
  if (!tab) return { found: false, url: "", ok: false, detail: "no tab of the case's site is open", wall: null };
  const wall = await detectWall(tab).catch(() => null);
  const r = await check(tab, ctx).catch((e: Error) => ({ ok: false, detail: `check error: ${String(e?.message ?? e).split("\n")[0]}` }));
  return { found: true, url: tab.url(), ok: r.ok, detail: r.detail, wall };
}
