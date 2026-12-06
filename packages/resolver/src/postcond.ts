/**
 * CORE2-4 (SPEC-5 §5.3): postconditions per intent. A typed registry `kind -> checks`, checked by code on the page
 * after each act. A checklist tick, a saved learning step and a replayed step all need a passed check (PC-1); a model
 * claim ("DONE", `plan_step`) never counts. Pure and value-blind: `{param}` spans are matched by the text hashes the
 * run already keeps (the same way as `nameMatches`), so no value is built here, logged or sent to a model (R2).
 *
 * Stored shape (PC-4, D-core2-41): a step's `post` holds the short form SPEC-5 §5.2 shows (`{ kind: "open_item",
 * header: "{contact}", ready: {role, name} }`). `checksOf` turns it into the WebArena-style list `[{ locator,
 * required_contents }]` (WebArena `program_html`, Apache-2.0: the shape only), the one form code and the bench check.
 * A recipe may also carry that list itself as `post.checks`; `checkPost` then runs it instead.
 *
 * | kind        | checks (all filled from `{param}` by code) |
 * | open_url    | the tab URL fits `url` (and page `page` when named) |
 * | search      | the search box shows filled (the executor read it back, D-147); a row named `item` (when named) |
 * | open_item   | a heading named `header`; the `ready` control is on the page (when named) |
 * | type        | the box shows filled (read back by the executor, D-147) |
 * | select      | the box shows filled (the executor chose the option by its text) |
 * | click       | the page `page` after it, or the `visible` control shows (when named; else the act's own check) |
 * | send        | a page text is `contains` and the `composer` is empty |
 * | submit      | the page `page` after it, or a receipt reference shows |
 * | play        | a heading includes `title` |
 * | gate        | no gate of kind `gate` is on the page |
 *
 * The page is read as the value-blind snapshot gives it: labels, headings and field states in clear, other free text
 * only as hashes (`text_hashes`). So `exact_match` on free text compares hashes; `must_include` reads labels only.
 */
import type { RecipePage, StepKind } from "@orchesh/shared";
import { scanGates, textHash, type SnapEl, type Snapshot } from "@orchesh/snapshot";
import { nameMatches, pageMatches, urlMatches, type ParamHashes } from "./v4.ts";

/** Playwright `expect.poll` intervals (100, 250, 500, 1000 ms, then 1000 ms) up to about the 5 s default timeout. */
export const POST_POLL_MS: readonly number[] = [100, 250, 500, 1000, 1000, 1000, 1000];
/** The postcondition timeout (SPEC-5 §5.3): the sum of the poll waits stays under it. */
export const POST_TIMEOUT_MS = 5_000;

/** What a check looks at (WebArena `locator`): elements by role (+ name), any page text, the URL, a recipe page, a gate. */
export type PostLocator =
  | { role: string; name?: string; row?: boolean }
  | { text: true }
  | { url: string }
  | { page: string }
  | { gate: string };

/** WebArena `required_contents`, plus the field state the value-blind snapshot keeps. */
export interface PostContents {
  exact_match?: string;
  must_include?: string;
  state?: "empty" | "filled";
}

export interface PostCheck {
  locator: PostLocator;
  required_contents?: PostContents;
  /** The located thing must NOT be there (a gate that is gone). */
  absent?: true;
}

/** A control named by role + name (a literal or a template), as `ready`, `box`, `composer`, `visible` name it. */
export interface PostControl { role: string; name?: string }

/** The short form a recipe step stores (SPEC-5 §5.2 example); `checks` is the long form of the same thing (PC-4). */
export interface Post {
  kind: string;
  /** search: the query template; item: a row the list must hold after the search. */
  query?: string;
  item?: string;
  box?: PostControl;
  /** open_item: the header name template and the control that shows the item is ready. */
  header?: string;
  ready?: PostControl;
  /** send: the text the last outgoing message holds, and the box that must be empty after it. */
  contains?: string;
  composer?: PostControl;
  /** play: the title template the watch page heading includes. */
  title?: string;
  /** click / submit / open_url: the recipe page id after the act. */
  page?: string;
  visible?: PostControl;
  url?: string;
  /** submit: a receipt reference is enough when no page id is named. */
  receipt?: boolean;
  /** gate: the gate kind that must be gone. */
  gate?: string;
  checks?: PostCheck[];
}

export interface PostPage {
  snap: Snapshot;
  /** The tab's host (the snapshot has the path only). */
  host?: string;
  /** Text hashes of each param's value for this run (run value, default, profile). */
  hashes: ParamHashes;
  /** Recipe pages, for a `page` locator. */
  pages?: Readonly<Record<string, RecipePage>>;
}

export type PostResult = { pass: true } | { pass: false; reason: string };

const KINDS: ReadonlySet<string> = new Set<StepKind>(["open_url", "search", "open_item", "type", "select", "click", "send", "submit", "play", "gate"]);
const RECEIPT = /\b(arn|reference|acknowledg\w*|receipt|order (?:id|no|number)|submitted|success\w*)\b/i;
/** Word-boundary marks: a `must_include` span starts after one of these and ends before one (as templateOf). */
const START = /[\s(["'“‘/:-]/;
const END = /[\s)\]"'”’,.!?:;/-]/;

/** Reads a stored `post` (a loose JSON object in the recipe) as a Post, or undefined when it is not one. */
export function asPost(v: unknown): Post | undefined {
  if (!v || typeof v !== "object" || typeof (v as { kind?: unknown }).kind !== "string") return undefined;
  return v as Post;
}

const roleLoc = (c: PostControl): PostLocator => ({ role: c.role, ...(c.name ? { name: c.name } : {}) });

/** The WebArena-style checks of a short-form post (the registry). An unknown kind has no check (nothing to prove). */
export function checksOf(post: Post): PostCheck[] {
  if (!KINDS.has(post.kind)) return [];
  const out: PostCheck[] = [];
  const page = post.page ? [{ locator: { page: post.page } }] : [];
  switch (post.kind as StepKind) {
    case "open_url":
      if (post.url) out.push({ locator: { url: post.url } });
      out.push(...page);
      break;
    case "search":
      if (post.box) out.push({ locator: roleLoc(post.box), required_contents: { state: "filled" } });
      if (post.item) out.push({ locator: { role: "button", row: true }, required_contents: { exact_match: post.item } });
      break;
    case "open_item":
      if (post.header) out.push({ locator: { role: "heading" }, required_contents: { exact_match: post.header } });
      if (post.ready) out.push({ locator: roleLoc(post.ready) });
      break;
    case "type":
    case "select":
      if (post.box) out.push({ locator: roleLoc(post.box), required_contents: { state: "filled" } });
      break;
    case "click":
      out.push(...page);
      if (post.visible) out.push({ locator: roleLoc(post.visible) });
      break;
    case "send":
      // shortcut: a text on the page is the value, not "the last outgoing bubble" (no direction in the snapshot) — upgrade: outgoing rows marked in the snapshot (SHORTCUTS 285)
      if (post.contains) out.push({ locator: { text: true }, required_contents: { exact_match: post.contains } });
      if (post.composer) out.push({ locator: roleLoc(post.composer), required_contents: { state: "empty" } });
      break;
    case "submit":
      if (post.page) out.push(...page);
      else if (post.receipt !== false) out.push({ locator: { text: true }, required_contents: { must_include: "{@receipt}" } });
      break;
    case "play":
      if (post.title) out.push({ locator: { role: "heading" }, required_contents: { must_include: post.title } });
      break;
    case "gate":
      if (post.gate) out.push({ locator: { gate: post.gate }, absent: true });
      break;
  }
  return out;
}

/** Does some word-bounded span of `label` read as `template` (value spans by hash)? */
function includes(template: string, label: string | undefined, hashes: ParamHashes): boolean {
  if (label === undefined) return false;
  const s = label.replace(/\s+/g, " ").trim();
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && !START.test(s[i - 1]!)) continue;
    for (let j = s.length; j > i; j--) {
      if (j < s.length && !END.test(s[j]!)) continue;
      if (nameMatches(template, s.slice(i, j), hashes)) return true;
    }
  }
  return false;
}

/** Hashes a template can have as one whole text (a free text node): a lone `{param}`, or a literal text. */
function wholeHashes(template: string, hashes: ParamHashes): ReadonlySet<string> {
  const p = /^\{([a-z][a-z0-9_]{0,39})\}$/.exec(template.trim());
  if (p) return hashes(p[1]!) ?? new Set();
  return /[{}]/.test(template) ? new Set() : new Set([textHash(template)]);
}

const located = (l: PostLocator, page: PostPage): SnapEl[] => {
  if (!("role" in l)) return [];
  return page.snap.els.filter((e) => !e.secret && e.role === l.role && (l.row === undefined || !!e.row === l.row)
    && (l.name === undefined || nameMatches(l.name, e.label, page.hashes)));
};

const say = (l: PostLocator) =>
  "role" in l ? `${l.row ? "list row" : l.role}${l.name ? ` "${l.name}"` : ""}` : "text" in l ? "page text" : "url" in l ? `the page ${l.url}` : "page" in l ? `page ${l.page}` : `the ${l.gate.toLowerCase()} step`;

/** One check on the page. The reason names templates and roles only, never a value. */
export function checkOne(c: PostCheck, page: PostPage): PostResult {
  const l = c.locator;
  const want = c.required_contents;
  const fail = (reason: string): PostResult => ({ pass: false, reason });
  if ("url" in l) {
    const ok = page.host !== undefined && urlMatches(l.url, page.host, page.snap.url_path);
    return ok === !c.absent ? { pass: true } : fail(c.absent ? `the tab is still on ${l.url}` : `the tab is not on ${l.url}`);
  }
  if ("page" in l) {
    const p = page.pages?.[l.page];
    const ok = !!p && pageMatches(p, page.host, page.snap);
    return ok === !c.absent ? { pass: true } : fail(c.absent ? `page ${l.page} still shows` : `the page after it is not page ${l.page}`);
  }
  if ("gate" in l) {
    const on = scanGates(page.snap).gates.some((g) => g.kind === l.gate);
    return on === !c.absent ? { pass: true } : fail(c.absent ? `${say(l)} still shows` : `${say(l)} does not show`);
  }
  if ("text" in l) {
    const labels = page.snap.els.filter((e) => !e.secret && e.label !== undefined).map((e) => e.label!);
    let ok = true;
    if (want?.exact_match !== undefined) {
      const tpl = want.exact_match;
      const free = new Set(page.snap.text_hashes);
      ok = labels.some((t) => nameMatches(tpl, t, page.hashes)) || [...wholeHashes(tpl, page.hashes)].some((h) => free.has(h));
      if (!ok) return fail(`no text on the page is "${tpl}"`);
    }
    if (want?.must_include !== undefined) {
      const tpl = want.must_include;
      ok = tpl === "{@receipt}" ? labels.some((t) => RECEIPT.test(t)) : labels.some((t) => includes(tpl, t, page.hashes));
      if (!ok) return fail(tpl === "{@receipt}" ? "no receipt or reference shows" : `no text on the page holds "${tpl}"`);
    }
    return { pass: true };
  }
  const els = located(l, page);
  if (c.absent) return els.length ? fail(`${say(l)} still shows`) : { pass: true };
  if (!els.length) return fail(`no ${say(l)} on the page`);
  if (want?.state && !els.some((e) => (want.state === "empty" ? e.state === "empty" || e.state === undefined : e.state === "filled"))) {
    return fail(`the ${say(l)} is not ${want.state}`);
  }
  if (want?.exact_match !== undefined && !els.some((e) => nameMatches(want.exact_match!, e.label, page.hashes))) {
    return fail(`no ${say(l)} is "${want.exact_match}"`);
  }
  if (want?.must_include !== undefined && !els.some((e) => includes(want.must_include!, e.label, page.hashes))) {
    return fail(`no ${say(l)} holds "${want.must_include}"`);
  }
  return { pass: true };
}

/** All checks of a post on the page (PC-1). No check = pass: the act's own check (expect, read-back) is the proof. */
export function checkPost(post: Post | undefined, page: PostPage): PostResult {
  if (!post) return { pass: true };
  const checks = post.checks?.length ? post.checks : checksOf(post);
  for (const c of checks) {
    const r = checkOne(c, page);
    if (!r.pass) return r;
  }
  return { pass: true };
}
