/**
 * FX5.1 Explorer call (TRAINING_LOOP §6): one AI action toward the goal, from a value-blind snapshot.
 *
 * Prompt `explorer` (large model, tool `act`, tool_choice auto per A-87 in call.ts), purpose `explore`, one ai_usage
 * row per request (run id + session id, written in the caller's tx). Cache order is the prompt's own: rules (system),
 * then goal + guide + value names + files + allowed sites (cached block), then done steps, last error, snapshot last.
 *
 * Size (D-102): the page goes as `toBudgetTable` (actionable elements, repeated runs cut, labels capped, hard ~7k-char
 * budget; same ids as the full snapshot the server validates with; an open dialog and the elements that are new since
 * the last act go first and are cut last, with one line that says what the last act changed); done steps as the last DONE_KEEP intents + a count.
 *
 * PRIVACY (R2, R3): inputs are names, labels, intents and the snapshot table (no text_hashes, no values). The guide
 * text and the goal are PII-scanned by call() (fail closed: pii_blocked).
 */
import { call } from "@orchesh/ai-proxy";
import { sayRulesUsed } from "../brain/rule-use-post";
import { and, eq, isNotNull, rules, rulesFor, sessionValues, users, workSessions, type MemoryRow, type Tx } from "@orchesh/db";
import { zAiPurpose } from "@orchesh/shared";
import { diffSnapshots, EXPLORER_TABLE_CHARS, fnv64Hex, fnv64PrefixScan, textHash, toBudgetTable, type Snapshot } from "@orchesh/snapshot";
import { zExploreAct, zTidy, type ExploreAct, type Tidy } from "./explore-schema";
import { ASKED_HASH, sessionFileNames, sessionValueNames } from "../sessions";
import { guideWithRules } from "../memory/memory";

/** Default token cap of one training run when the user's settings name none (60 steps x ~600 tokens + slack). */
export const TRAINING_TOKEN_CAP = 120_000;

/** Hosts with a confirmed `allow` rule (the only sites OPEN may go to; F-15). */
export async function allowedHosts(tx: Tx): Promise<string[]> {
  const rows = await tx.selectDistinct({ domain: rules.domain }).from(rules)
    .where(and(eq(rules.verdict, "allow"), isNotNull(rules.approvedAt), eq(rules.reviewNeeded, false)));
  return rows.map((r) => r.domain.trim().toLowerCase()).sort();
}

/** Token cap for a training run: users.settings.runTokenCap when set, else TRAINING_TOKEN_CAP. */
// shortcut: `runTokenCap` is read loosely from users.settings (UserSettings has no such key yet) — upgrade: add it to UserSettings and the Settings page
export async function runTokenCap(tx: Tx, userId: string): Promise<number> {
  const [u] = await tx.select({ s: users.settings }).from(users).where(eq(users.id, userId)).limit(1);
  const cap = (u?.s as { runTokenCap?: unknown } | undefined)?.runTokenCap;
  return typeof cap === "number" && Number.isInteger(cap) && cap > 0 ? cap : TRAINING_TOKEN_CAP;
}

export interface ExplorerInput {
  runId: string;
  userId: string;
  sessionId: string;
  goal: string;
  guide?: string;
  /** Intents of the steps saved so far, in order. */
  done: string[];
  lastError?: string;
  /** null: no page yet (the first act must be OPEN). */
  snap: Snapshot | null;
  /** The page before the last act that ran: the table then says what that act changed and lists the new elements first. */
  before?: Snapshot;
  /** Extra line for the explorer (e.g. "the site of the current tab is not known"). */
  note?: string;
  /** M5 D3: host the run works on: the user's approved rules for it (and the `me` rules) go into the guide. */
  site?: string;
}

const list = (rows: string[]) => (rows.length ? rows.join("\n") : "(none)");
/** Done steps sent to the explorer: the last ones, numbered as saved, after a count of the earlier ones. */
const DONE_KEEP = 15;
const doneList = (done: string[]) => {
  const from = Math.max(0, done.length - DONE_KEEP);
  const rows = done.slice(from).map((d, i) => `${from + i + 1}. ${d}`);
  return from ? `(${from} earlier steps done)\n${rows.join("\n")}` : list(rows);
};

/** Code-built context after the allowed sites (stable for the run, so it stays in the cached prefix). */
const NEW_SITE_NOTE = "A site that is not in this list may still be the target: use OPEN with its https address as a request. "
  + "Code then asks the user to allow that site once and opens it for you. Do not use STUCK only because a site is not in this list.";

/**
 * Code-built note after the value names (stable, cached): what a "[session.x]" tag in the page table means. Without it
 * the AI could not tell that a search result row shown as "[session.search_query]" is the contact it searched for, and
 * clicked a near-name row instead (WhatsApp run 01a247d2, 6 Dec 2026). The value itself is never sent (R2).
 */
export const SESSION_TAG_NOTE = 'In the page table, "[session.x]" means the page shows the text of value session.x there '
  + "(you never see the value itself). For example, a search result or chat shown as [session.search_query] has exactly the "
  + "text that was typed in the search: it is the item you searched for, so act on it. "
  + '"[starts with session.x]" means a word there starts with the value of session.x (a contact "chinnuuu" when the value '
  + 'is "chinnu"). Prefer an item tagged [session.x] (exact) over one tagged [starts with session.x]. If exactly one item '
  + "has the [starts with session.x] tag, it is the item you searched for. If two or more items have it (\"Ram\" matches "
  + '"Ramesh" and "Ramya"), do not guess: use STUCK and say which items match, so the user picks. '
  + "A field you typed shows as filled; you never see its text. Judge by the [session.x] / [starts with session.x] tags, not by visible text.";

/** The {{value_names}} block: names, labels and whether each is filled (never a value, R2), then SESSION_TAG_NOTE. */
export function valueNamesBlock(values: { name: string; label: string; filled: boolean }[]): string {
  return `${list(values.map((v) => `${v.name}: ${v.label}${v.filled ? "" : " (empty: use ASK)"}`))}\n${SESSION_TAG_NOTE}`;
}

/** M9 H1: bindHash (salted, lower-cased value hash taken at write time) -> value name, plus the session's salt. */
export interface PrefixTags { salt: string; hashes: ReadonlyMap<string, string> }

/** Shortest word prefix that may match a value (shorter ones would tag half the page), and the longest one hashed. */
const PREFIX_MIN = 3;
const PREFIX_MAX = 48;

const HIGH_HALVES = new WeakMap<ReadonlyMap<string, string>, Set<number>>();
/** High 32 bits of each value hash (cached per map): most prefixes are dropped on one number compare. */
const highHalves = (m: ReadonlyMap<string, string>) => {
  let s = HIGH_HALVES.get(m);
  if (!s) HIGH_HALVES.set(m, (s = new Set([...m.keys()].map((h) => parseInt(h.slice(0, 8), 16)))));
  return s;
};

/**
 * M9 H1: every run of text that starts at a word start and, lower-cased, hashes like a session value (>= 3 chars)
 * is replaced, up to the end of the word it ends in, by "[starts with session.x]" ("chinnuuuuuuu" with the value
 * "chinnu"; "Chinnu Kumarr (you)" with "chinnu kumar"). The rest of the text stays. Hashes only (bindHash of the
 * value, the same salt and normalising: lower case, one space), no decrypt; the longest match at a word start wins.
 */
export function startsWithTags(text: string, prefix: PrefixTags | undefined): string {
  if (!prefix?.hashes.size || text.length < PREFIX_MIN) return text;
  // One lower-cased, one-space copy of the text, with the source index of each char and its word starts.
  let low = "";
  const at: number[] = [];
  const starts: number[] = [];
  for (let j = 0; j < text.length; ) {
    const cp = String.fromCodePoint(text.codePointAt(j)!);
    if (/\s/.test(cp)) {
      if (low && !low.endsWith(" ")) { low += " "; at.push(j); }
    } else {
      if (!low || low.endsWith(" ")) starts.push(low.length);
      for (const c of cp.toLowerCase()) { low += c; at.push(j); }
    }
    j += cp.length;
  }
  const his = highHalves(prefix.hashes);
  let out = "";
  let from = 0; // source index copied up to
  for (const w of starts) {
    if (at[w]! < from) continue; // inside a span already tagged
    let name: string | undefined;
    let len = 0;
    // The longest match wins; a hex is built only when the high half is one of a value's.
    fnv64PrefixScan(prefix.salt, low.slice(w), PREFIX_MIN, PREFIX_MAX, (hi, lo, k) => {
      if (!his.has(hi)) return;
      const n = prefix.hashes.get(fnv64Hex(hi, lo));
      if (n) { name = n; len = k; }
    });
    if (!name) continue;
    let stop = at[w + len - 1]! + 1; // source index after the last matched char
    while (stop < text.length && /\S/.test(text[stop]!)) stop++; // to the end of that word
    out += `${text.slice(from, at[w])}[starts with ${name}]`;
    from = stop;
  }
  return from ? out + text.slice(from) : text;
}

/**
 * R2 backstop: page text that equals a value of this session (the search box's text echoed as "results for <x>", a
 * chosen option) is not sent to the AI. Exact match on the normalised text hash, no decrypt. The text is replaced by
 * the value's NAME in brackets ("[session.search_query]"), not deleted: with a blank, the AI could not see that a box
 * already holds a value (it typed an old search term in a chat search and could not tell why nothing matched).
 * M9 H1: a word that starts with a value shows as "[starts with session.x]" (startsWithTags).
 * A list option equal to a value, or starting with one, is dropped instead: its place in an ordered list (states, months) would show it.
 */
// shortcut: word-start prefixes only; a value in the middle of a word ("xchinnu") still shows — upgrade: hash every substring start, not only word starts
export function withoutSessionText(snap: Snapshot, names: ReadonlyMap<string, string>, prefix?: PrefixTags): Snapshot {
  if (!names.size && !prefix?.hashes.size) return snap;
  const tag = (t: string | undefined) => {
    if (t === undefined) return undefined;
    const n = names.get(textHash(t));
    return n ? `[${n}]` : startsWithTags(t, prefix);
  };
  return {
    ...snap,
    els: snap.els.map((e) => {
      const el = { ...e };
      if (el.label !== undefined) el.label = tag(el.label);
      if (el.selected !== undefined) el.selected = tag(el.selected);
      if (el.options) el.options = el.options.filter((o) => !names.has(textHash(o)) && startsWithTags(o, prefix) === o);
      return el;
    }),
  };
}

/**
 * textHash -> value name (exact tags) and bindHash -> value name with the session's salt (H1 starts-with tags) of
 * every filled value of the session. Hashes taken at write time only, no decrypt.
 */
async function sessionValueTags(tx: Tx, sessionId: string): Promise<{ exact: Map<string, string>; prefix: PrefixTags }> {
  const rows = await tx.select({ name: sessionValues.name, h: sessionValues.textHash, b: sessionValues.bindHash })
    .from(sessionValues).where(eq(sessionValues.sessionId, sessionId));
  const filled = rows.filter((r) => r.h !== ASKED_HASH);
  const [s] = await tx.select({ salt: workSessions.bindSalt }).from(workSessions).where(eq(workSessions.id, sessionId)).limit(1);
  return {
    exact: new Map(filled.map((r) => [r.h, r.name])),
    prefix: { salt: s?.salt ?? "", hashes: s ? new Map(filled.map((r) => [r.b, r.name])) : new Map() },
  };
}

/**
 * The explorer prompt vars from what explore() read (pure; tested). M5 D3: the user's approved rules (site + me) go
 * first in `guide` as "Rules the user taught you:" (lib/memory), before the hints and the guide.
 */
export function explorerVars(
  input: Pick<ExplorerInput, "goal" | "guide" | "done" | "lastError" | "note" | "snap">,
  got: { values: { name: string; label: string; filled: boolean }[]; files: { name: string; label: string }[]; sites: string[]; rules: Pick<MemoryRow, "text">[]; table?: string },
) {
  return {
    goal: input.goal.slice(0, 500),
    guide: (guideWithRules(input.guide, got.rules) ?? "").slice(0, 4000),
    // Names + labels + whether the session has the value yet; never the value (R2). Then what a "[session.x]" tag means.
    value_names: valueNamesBlock(got.values),
    file_names: list(got.files.map((f) => `${f.name}: ${f.label}`)),
    // D-101: the kit prompt says "OPEN: only a URL on an allowed site"; code adds how a new site works (prompt text unchanged).
    allowed_sites: `${list(got.sites)}\n${NEW_SITE_NOTE}`,
    done_steps: doneList(input.done),
    last_error: [input.lastError, input.note].filter(Boolean).join("\n").slice(0, 500),
    snapshot: got.table ?? "(no page is open yet: use OPEN with the https address of the site for this task)",
  };
}

/** One explorer turn. Throws AiError (the caller counts it as a failed try or pauses on caps). */
export async function explore(tx: Tx, input: ExplorerInput): Promise<{ act: ExploreAct; turns: number }> {
  const values = await sessionValueNames(tx, input.sessionId);
  const files = await sessionFileNames(tx, input.sessionId);
  const sites = await allowedHosts(tx);
  const delta = input.snap && input.before ? diffSnapshots(input.before, input.snap) : undefined;
  const tags = input.snap ? await sessionValueTags(tx, input.sessionId) : undefined;
  const table = input.snap && tags ? toBudgetTable(withoutSessionText(input.snap, tags.exact, tags.prefix), EXPLORER_TABLE_CHARS, delta) : undefined;
  // M5 D3: read per call, so a rule taught while the run works applies at its next step. Checked when saved (D6).
  // M10 I6: replay repair reads the site + subagent rules itself (loop.ts aiResolve, repair-notes skillContext).
  const taught = await rulesFor(tx, { site: input.site ?? null });
  await sayRulesUsed(tx, input, taught); // M12 J9: "using your rule: …" once per rule per run (savepoint, never throws)
  const vars = explorerVars(input, { values, files, sites, rules: taught, table: table?.text });
  const out = await call(
    { purpose: zAiPurpose.enum.explore, prompt: "explorer", vars, schema: zExploreAct },
    { tx, userId: input.userId, runId: input.runId, sessionId: input.sessionId, runTokenCap: await runTokenCap(tx, input.userId) },
  );
  // One line per explorer call (D-102): counts only, never page content or a value.
  const u = out.usage;
  console.log(`explore: run ${input.runId} step ${input.done.length + 1} in ${u.input} cache_read ${u.cacheRead} cache_write ${u.cacheWrite} out ${u.output} els ${table ? `${table.sent}/${table.total}` : "no page"}`);
  return { act: out.output, turns: out.turns };
}

/** FX5.6 tidy call (small model, forced tool): step names, focus/scroll noise to merge, idempotent flags, keywords. */
export async function tidy(
  tx: Tx,
  ctx: { userId: string; runId: string; sessionId: string },
  steps: { id: string; intent: string; op?: string; target?: { role: string; label: string[] }; value?: string; gate?: string | null; by?: string }[],
): Promise<Tidy> {
  const out = await call(
    { purpose: zAiPurpose.enum.tidy, prompt: "recipe-tidy", vars: { steps: JSON.stringify(steps) }, schema: zTidy },
    // The tidy call runs after the run's last step: it is not held to the run's token cap.
    { tx, userId: ctx.userId, runId: ctx.runId, sessionId: ctx.sessionId, runTokenCap: Number.MAX_SAFE_INTEGER },
  );
  return out.output;
}
