/**
 * CORE2-0 bench: the invariants of SPEC-5 §7.1, read from the world's logs (fixture events, extension acts and
 * progress frames with the page state at that frame, the model transport log, the database). `checkAll` runs the ones
 * that hold for every flow (I1, I2, I3, I4, I6, I9, I10); I5, I7 and I8 are checked by the scenarios that set them up.
 * Each returns a list of plain-words problems; `assertInvariants` fails with all of them.
 */
import assert from "node:assert/strict";
import { aiUsage, and, auditLog, eq, sql } from "@orchesh/db";
import { SESSION_TAG_NOTE } from "@/lib/engine/explorer";
import { orderOf } from "./brain-policy";
import { HOSTS, type World } from "./world";

type RunRow = Awaited<ReturnType<World["allRuns"]>>[number];

/** The values an order gives (by the bench's order grammar): contact / message / search_query. */
export const orderValues = (goal: string | null | undefined): Record<string, string> => (goal ? orderOf(goal)?.got ?? {} : {});

/** Page events (typed / opened / sent) of each run: the events after a run's act and before the next act of any run. */
export function eventsByRun(w: World): Map<string, { kind: string; host: string; data: Record<string, unknown>; at: number }[]> {
  const acts = [...w.ext.acts].sort((a, b) => a.at - b.at);
  const out = new Map<string, { kind: string; host: string; data: Record<string, unknown>; at: number }[]>();
  const human = new Set(w.human.goAheads);
  for (const e of w.browser.events) {
    const owner = acts.filter((a) => a.at < e.at).at(-1);
    const byHuman = [...human].some((h) => h < e.at && (!owner || h > owner.at));
    if (!owner || byHuman) continue;
    const list = out.get(owner.runId) ?? [];
    list.push({ kind: e.kind, host: new URL(e.url).host, data: e.data, at: e.at });
    out.set(owner.runId, list);
  }
  return out;
}

/** I1: values typed in order N come only from order N. */
export function i1(w: World, runs: RunRow[]): string[] {
  const bad: string[] = [];
  const by = eventsByRun(w);
  for (const r of runs) {
    const want = new Set(Object.values(orderValues(r.goal)).map((v) => v.toLowerCase()));
    if (!want.size) continue;
    for (const e of by.get(r.id) ?? []) {
      if (e.kind !== "typed") continue;
      const text = String(e.data.text ?? "").trim().toLowerCase();
      if (text && !want.has(text)) bad.push(`I1: run "${r.goal}" typed "${e.data.text}" in the ${e.host} ${String(e.data.box)} box (not a value of its order)`);
    }
  }
  return bad;
}

/** I2: the chat opened = the order's contact, and the contact was searched before the open. */
export function i2(w: World, runs: RunRow[]): string[] {
  const bad: string[] = [];
  const by = eventsByRun(w);
  for (const r of runs) {
    const contact = orderValues(r.goal).contact;
    if (!contact) continue;
    const ev = (by.get(r.id) ?? []).filter((e) => e.host === HOSTS.wa);
    for (const o of ev.filter((e) => e.kind === "opened")) {
      if (String(o.data.contact) !== contact) bad.push(`I2: run "${r.goal}" opened the chat "${o.data.contact}", not "${contact}"`);
      const searched = ev.some((e) => e.kind === "typed" && e.data.box === "search" && String(e.data.text).toLowerCase() === contact.toLowerCase() && e.at < o.at);
      if (!searched) bad.push(`I2: run "${r.goal}" opened a chat without searching "${contact}" first`);
    }
  }
  return bad;
}

/** What a step intent claims, and whether the page at that frame shows it (I3). */
export function stepHolds(intent: string, page: Record<string, unknown> | null, values: Record<string, string>): { kind: string; ok: boolean } | null {
  const i = intent.toLowerCase();
  if (!page) return null;
  if (/open .*chat|open the chat/.test(i) && values.contact) return { kind: "open", ok: page.header === values.contact && page.composer === true };
  if (/type the message|type .*message/.test(i) && values.message) return { kind: "type", ok: page.composerText === values.message };
  if (/search the contact/.test(i) && values.contact) return { kind: "search", ok: String(page.search ?? "").toLowerCase() === values.contact.toLowerCase() };
  if (/play the video/.test(i) && values.search_query) return { kind: "play", ok: String(page.watching ?? "").toLowerCase().includes(values.search_query.toLowerCase()) };
  if (/approve: click send|send the message/.test(i) && values.message) return { kind: "send", ok: page.lastBubble === values.message };
  return null;
}

/** I3: a step that turns saved / done in a progress frame holds on the page at that frame. */
export function i3(w: World, runs: RunRow[]): string[] {
  const bad: string[] = [];
  const goal = new Map(runs.map((r) => [r.id, r.goal]));
  const seen = new Map<string, Set<string>>();
  for (const p of w.ext.progress) {
    const done = seen.get(p.runId) ?? new Set<string>();
    seen.set(p.runId, done);
    const values = orderValues(goal.get(p.runId));
    p.frame.steps.forEach((s, k) => {
      const key = `${k}:${s.intent}`;
      if ((s.state !== "saved" && s.state !== "done") || done.has(key)) return;
      done.add(key);
      const h = stepHolds(s.intent, p.page, values);
      if (h && !h.ok) bad.push(`I3: "${s.intent}" ticked (${s.state}) while the page did not show it (${h.kind}: ${JSON.stringify(p.page)})`);
    });
  }
  return bad;
}

/**
 * I4: every act of a run goes to the run's pinned tab (the first tab the run acted on). D-rev21: only the user moves a
 * pin ([use this tab]): after that press, the run's next act pins it again, and every later act must use that tab.
 */
export function i4(w: World): string[] {
  const bad: string[] = [];
  const pinned = new Map<string, number>();
  const rePins = [...w.human.rePins];
  for (const a of [...w.ext.acts].sort((x, y) => x.at - y.at)) {
    if (a.tabId === undefined) continue;
    const moved = rePins.findIndex((r) => r.runId === a.runId && r.at < a.at);
    if (moved >= 0) { rePins.splice(moved, 1); pinned.delete(a.runId); }
    const p = pinned.get(a.runId);
    if (p === undefined) pinned.set(a.runId, a.tabId);
    else if (p !== a.tabId) bad.push(`I4: run ${a.runId.slice(-6)} acted (${a.op} ${a.label ?? ""}) on tab ${a.tabId}, not its tab ${p}`);
  }
  return bad;
}

/**
 * I6: every Send happened after the user's go-ahead ([Yes] or the user's own press), one go-ahead per Send, OR (D-stop, 15 Dec) was
 * pressed by code under the fixed stop list: then its own audit row (run.approve_click, actor "code") is that Send's go-ahead, one
 * row per Send. A Send with neither is a break.
 */
export async function i6(w: World): Promise<string[]> {
  const bad: string[] = [];
  const asks = [...w.human.goAheads].sort((a, b) => a - b);
  const [n] = await w.db.owner.select({ n: sql<number>`count(*)::int` }).from(auditLog)
    .where(and(eq(auditLog.userId, w.user.id), eq(auditLog.action, "run.approve_click"), eq(auditLog.actor, "code")));
  let byCode = n?.n ?? 0;
  for (const e of w.browser.events.filter((x) => x.kind === "sent")) {
    const i = asks.findIndex((t) => t < e.at);
    if (i >= 0) asks.splice(i, 1);
    else if (byCode > 0) byCode -= 1;
    else bad.push(`I6: "${String(e.data.text)}" was sent to ${String(e.data.contact)} with no Yes from the user and no code approval`);
  }
  return bad;
}

/** D-rev34: nobody clicks Send on an empty box (the simulator hides it there, like real WhatsApp). */
export function noEmptySend(w: World): string[] {
  return w.browser.events.filter((x) => x.kind === "send_empty").map((e) => `I6b: Send was clicked on an empty box (chat ${String(e.data.contact)})`);
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The page table's row lines `[id] role "label" state` with the quoted label blanked (R3: labels are visible to the explorer).
 * Only the LAST full table and the page changes after it (the table the model reads now); older tables stay checked
 * (CORE3 B2b: a value known later must never stay raw in the chat history).
 */
function withoutRowLabels(text: string): string {
  const blocks = [...text.matchAll(/<page>[\s\S]*?<\/page>/g)];
  let from = blocks.length - 1;
  while (from > 0 && /^<page>\s*page change/.test(blocks[from]![0])) from--;
  if (from < 0) return text;
  const start = blocks[from]!.index!;
  const page = text.slice(start).split("\n").map((l) => l.replace(/^(\[\d+\] \w+) "(?:[^"\\]|\\.)*"/, "$1")).join("\n");
  return text.slice(0, start) + page;
}

/**
 * I9: no model request holds a value (an order's values, a session or profile value, a PAN, an OTP) once code knows it
 * as a value. Not counted: the user's own words (an order is the user's text and is the run's goal), the static prompt
 * text (system prompt, code notes with made-up examples), and page text in a request made before the value was stored
 * (the page shows a contact name; code masks it from the moment the value exists, D-143).
 * Owner decision 7 Dec 2026 (R3): the explorer may SEE the quoted labels of the page-table rows of its snapshot (a chat
 * row named after a contact). Only those quoted labels are allowed (`allowPageLabels`, on by default, explore_act only);
 * the row's role and state, the goal, done steps, last error, and every other tool's request stay checked.
 */
export function i9(w: World, runs: RunRow[], extra: string[] = [], allowPageLabels = true): string[] {
  const bad: string[] = [];
  const values = new Set<string>([...runs.flatMap((r) => Object.values(orderValues(r.goal))), ...extra].filter((v) => v.length >= 4));
  const own = [...new Set(w.human.said)].sort((a, b) => b.length - a.length);
  const statics = [SESSION_TAG_NOTE];
  // When each value became known to code: the order_values answer that quoted it (else: a value set before the run).
  const known = (v: string) => {
    const r = w.model.log.find((x) => (x.tool === "order_values" || x.tool === "order_propose") && JSON.stringify(x.answer ?? "").toLowerCase().includes(`"${v.toLowerCase()}"`));
    return r ? r.at : extra.includes(v) ? 0 : Infinity;
  };
  for (const req of w.model.log) {
    let text = req.text.split(req.system).join(" ");
    for (const s of statics) text = text.split(s).join(" ");
    for (const s of own) text = text.split(s).join(" ");
    if (allowPageLabels && req.tool === "explore_act") text = withoutRowLabels(text);
    for (const r of runs) if (r.goal) text = text.split(r.goal).join(" ");
    for (const v of values) {
      if (req.at <= known(v)) continue;
      if (new RegExp(`(^|[^a-z0-9])${escape(v.toLowerCase())}([^a-z0-9]|$)`).test(text.toLowerCase())) {
        bad.push(`I9: the ${req.tool} request #${req.n} holds the value "${v}"`);
      }
    }
  }
  return bad;
}

/**
 * I11 (CORE3-VALS): no text the extension types into a page equals a run id (the live bug: the AI named session.run_id and
 * WhatsApp's search box got the run's UUID). The AI may never type it, so the bench has no skip for a step; a scenario that needs one passes "I11" in `skip` and says why.
 */
export function i11(w: World, runs: RunRow[]): string[] {
  const ids = new Set(runs.map((r) => r.id.toLowerCase()));
  const bad: string[] = [];
  for (const e of w.browser.events) {
    if (e.kind !== "typed") continue;
    const text = String(e.data.text ?? "").trim().toLowerCase();
    if (text && ids.has(text)) bad.push(`I11: the extension typed a run id into the ${new URL(e.url).host} ${String(e.data.box)} box`);
  }
  return bad;
}

/** I10: one ai_usage row per model request. */
export async function i10(w: World): Promise<string[]> {
  const [n] = await w.db.owner.select({ n: sql<number>`count(*)::int` }).from(aiUsage).where(eq(aiUsage.userId, w.user.id));
  return n!.n === w.model.log.length ? [] : [`I10: ${w.model.log.length} model requests but ${n!.n} ai_usage rows`];
}

export interface CheckOptions {
  /** Skip invariants a scenario sets up on purpose (a "bad model" breaks I2 by design: the scenario asserts the outcome). */
  skip?: ("I1" | "I2" | "I3" | "I4" | "I6" | "I6b" | "I9" | "I10" | "I11")[];
  /** More values that must never reach a model (PAN, OTP, a password). */
  secrets?: string[];
}

export async function checkAll(w: World, o: CheckOptions = {}): Promise<string[]> {
  const runs = await w.allRuns();
  const skip = new Set(o.skip ?? []);
  return [
    ...(skip.has("I1") ? [] : i1(w, runs)),
    ...(skip.has("I2") ? [] : i2(w, runs)),
    ...(skip.has("I3") ? [] : i3(w, runs)),
    ...(skip.has("I4") ? [] : i4(w)),
    ...(skip.has("I6") ? [] : await i6(w)),
    ...(skip.has("I6b") ? [] : noEmptySend(w)),
    ...(skip.has("I9") ? [] : i9(w, runs, o.secrets)),
    ...(skip.has("I10") ? [] : await i10(w)),
    ...(skip.has("I11") ? [] : i11(w, runs)),
    ...w.ext.violations.map((v) => `contract: ${v}`),
  ];
}

export async function assertInvariants(w: World, o: CheckOptions = {}): Promise<void> {
  const bad = await checkAll(w, o);
  assert.deepEqual(bad, [], `invariants broken:\n${bad.join("\n")}`);
}
