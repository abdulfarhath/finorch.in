/**
 * M3 C1: one chat is one conversation (changes loop 11.3 / D-119 "one thread per order"; FIX_DECISIONS_TAKEN).
 * Pure parts only: what a chat message is (a turn of the open run, a follow-up on the same site, or a new task), the
 * goal kept in the chat's working memory (D1, `chat_task_state`), and the context the explorer gets for a follow-up.
 * The DB parts are in app/(app)/chat/actions.ts (placeOrder).
 *
 * PRIVACY (R2, R3): the kept goal is the user's own order words after the caller's PII + secret scan; a goal that
 * looked like PII is stored as NOT_KEPT and never given to the explorer as context. No session value is read here.
 */
import { hintHasValue } from "./engine/hints";

/** A follow-up is possible this long after the chat's last run ended. */
export const FOLLOW_UP_MS = 30 * 60_000;
/** The stored goal of an order that looked like personal data or a secret. */
export const NOT_KEPT = "(not kept)";

const NEW_TASK = /^\s*(\/new\b|new order\b)[:\s]*/i;
/** "/new …" or "new order …": a fresh task, never a turn or a follow-up. */
export const isNewTask = (text: string) => NEW_TASK.test(text);
/** The order after "/new" / "new order" (may be empty: then only a new chat starts). */
export const newTaskText = (text: string) => text.replace(NEW_TASK, "").trim();

const NON_TERMINAL = new Set(["queued", "running", "waiting_human", "paused", "ready_to_submit"]);

export type ChatTurn =
  | { kind: "turn"; runId: string }
  /** Review fix 4: a run is open that is not this chat's task (the default session moved to a new chat). */
  | { kind: "busy"; runId: string }
  | { kind: "follow_up"; site: string; prevGoal: string }
  | { kind: "new" };

/** The host of a task site (a host, or an origin for the dev simulator), lower case; null when it does not parse. */
function siteHost(site: string): string | null {
  const raw = /^[a-z]+:\/\//i.test(site) ? site : `https://${site}`;
  return URL.canParse(raw) ? new URL(raw).hostname.toLowerCase() : null;
}
/** Same site: equal hosts, or one a subdomain of the other ("whatsapp.com" and "web.whatsapp.com"). */
const sameSite = (a: string, b: string) => a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);

/**
 * What a chat message is. `active`: the newest run of the chat's session that has not ended (`unstarted`: queued, the
 * extension never took it, no step: the caller fails it, so it takes no turns). `task`: the chat's working memory
 * (updatedAt = the run's start or end; runId = the run this chat started). `hosts`: the sites the message names
 * (site-check extractHosts). Order: "/new" -> new; an open run of THIS chat's task -> a turn of it; another open run
 * -> busy; an open task, or a run that ended less than FOLLOW_UP_MS ago, with a known site the message does not
 * contradict -> a follow-up there; else a new order.
 */
export function chatTurn(i: {
  text: string;
  hosts?: readonly string[];
  active: { id: string; status: string; unstarted?: boolean } | null;
  task: { status: string; site: string | null; goal: string; updatedAt: Date; runId?: string | null } | null;
  now: Date;
}): ChatTurn {
  if (isNewTask(i.text)) return { kind: "new" };
  if (i.active && NON_TERMINAL.has(i.active.status) && !i.active.unstarted) {
    return i.task?.runId === i.active.id ? { kind: "turn", runId: i.active.id } : { kind: "busy", runId: i.active.id };
  }
  const t = i.task;
  if (!t?.site) return { kind: "new" };
  // Review fix 5: "now search on amazon.in" after a WhatsApp task is a new order, not a follow-up on WhatsApp.
  const host = siteHost(t.site);
  if (host && (i.hosts ?? []).some((h) => !sameSite(h.toLowerCase(), host))) return { kind: "new" };
  const recent = i.now.getTime() - t.updatedAt.getTime() < FOLLOW_UP_MS;
  return t.status === "open" || recent ? { kind: "follow_up", site: t.site, prevGoal: t.goal } : { kind: "new" };
}

/** D1: the goal as kept in chat_task_state: one line, max 500 chars; NOT_KEPT when the caller's scan found PII / a secret. */
export function keptGoal(text: string, piiOrSecret: boolean): string {
  if (piiOrSecret) return NOT_KEPT;
  return text.replace(/\s+/g, " ").trim().slice(0, 500) || NOT_KEPT;
}

/**
 * The explorer guide line of a follow-up: the earlier task of this chat, as context only. Review fix 6: `isValue`
 * (a bind-hash check against the session's values, as a turn gets) drops it when a word run in it is a session value
 * that `order` (the new goal, which the explorer sees anyway) does not name (hintHasValue, R2).
 */
export function followUpGuide(prevGoal: string, isValue?: (words: string) => boolean, order?: string): string | undefined {
  const g = prevGoal.trim();
  if (!g || g === NOT_KEPT) return undefined;
  if (isValue && hintHasValue(g, isValue, order)) return undefined;
  return `Context: this is a follow-up in the same chat. The earlier task here was: "${g.slice(0, 300)}". `
    + "The tab may still show where that task ended: go on from the page as it is; do not start over unless the new goal needs it.";
}

/** Start page of a follow-up from the task's site (a host, or an origin): https, or http on localhost (the dev simulator). */
export function siteStartUrl(site: string): string | undefined {
  const raw = /^[a-z]+:\/\//i.test(site) ? site : `https://${site}`;
  if (!URL.canParse(raw)) return undefined;
  const u = new URL(raw);
  if (u.username || u.password) return undefined;
  const local = u.hostname === "localhost";
  if (u.protocol === "https:" ? local || !u.hostname.includes(".") : !(u.protocol === "http:" && local && u.port)) return undefined;
  return `${u.origin}/`;
}
