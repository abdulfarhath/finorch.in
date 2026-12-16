/**
 * M6 E2 (replaces D-core1's guessing; DECISIONS_LOG D-chat1): one chat is one conversation and one agent. A new
 * order needs a new chat (the rail's "new chat" button); a message in a chat is never asked "new or same?".
 * Pure parts only: what a chat message is (the first order, a turn of this chat's open run, or the next run of this
 * chat's agent), the goal kept in the chat's working memory (D1, `chat_task_state`), and the next run's context.
 * The DB parts are in app/(app)/chat/actions.ts (placeOrder).
 *
 * PRIVACY (R2, R3): the kept goal is the user's own order words after the caller's PII + secret scan; a goal that
 * looked like PII is stored as NOT_KEPT and never given to the explorer as context. No session value is read here.
 */
import { hintHasValue } from "./engine/hints";

/** The stored goal of an order that looked like personal data or a secret. */
export const NOT_KEPT = "(not kept)";

const NON_TERMINAL = new Set(["queued", "running", "waiting_human", "paused", "ready_to_submit", "needs_repair"]);

export type ChatTurn =
  | { kind: "first" }
  | { kind: "turn"; runId: string }
  /** `site`: where the next run starts (the task's site, or a host the message names: `newSite`). */
  | { kind: "next"; site: string | null; prevGoal: string; newSite: boolean };

/** The host of a task site (a host, or an origin for the dev simulator), lower case; null when it does not parse. */
function siteHost(site: string): string | null {
  const raw = /^[a-z]+:\/\//i.test(site) ? site : `https://${site}`;
  return URL.canParse(raw) ? new URL(raw).hostname.toLowerCase() : null;
}
/** Same site: equal hosts, or one a subdomain of the other ("chat-app.test" and "web.chat-app.test"). */
const sameSite = (a: string, b: string) => a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);

/**
 * What a chat message is. `task`: the chat's working memory (no row = no run was ever started in this chat).
 * `chatRun`: the run of THIS chat (task.runId) with its status (`unstarted`: queued, the extension never took it, no
 * step: the caller fails it, so it takes no turn). `hosts`: the sites the message names (site-check extractHosts).
 * No task -> first; this chat's run open -> turn; else next, on the task's site or on a host the message names.
 * The text itself never decides ("/new hi" is ordinary text), and there is no time window.
 */
export function chatTurn(i: {
  text: string;
  hosts?: readonly string[];
  task: { site: string | null; goal: string; runId?: string | null } | null;
  chatRun: { id: string; status: string; unstarted?: boolean } | null;
}): ChatTurn {
  const t = i.task;
  if (!t) return { kind: "first" };
  const r = i.chatRun;
  if (r && NON_TERMINAL.has(r.status) && !r.unstarted) return { kind: "turn", runId: r.id };
  const host = t.site ? siteHost(t.site) : null;
  const other = (i.hosts ?? []).map((h) => h.toLowerCase()).find((h) => !host || !sameSite(h, host));
  return other
    ? { kind: "next", site: other, prevGoal: t.goal, newSite: true }
    : { kind: "next", site: t.site, prevGoal: t.goal, newSite: false };
}

/** D1: the goal as kept in chat_task_state: one line, max 500 chars; NOT_KEPT when the caller's scan found PII / a secret. */
export function keptGoal(text: string, piiOrSecret: boolean): string {
  if (piiOrSecret) return NOT_KEPT;
  return text.replace(/\s+/g, " ").trim().slice(0, 500) || NOT_KEPT;
}

/**
 * The explorer guide line of the next run in a chat: the earlier task of this chat, as context only. Review fix 6: `isValue`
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

/** Start page of the next run from the task's site (a host, or an origin): https, or http on localhost (the dev simulator). */
export function siteStartUrl(site: string): string | undefined {
  const raw = /^[a-z]+:\/\//i.test(site) ? site : `https://${site}`;
  if (!URL.canParse(raw)) return undefined;
  const u = new URL(raw);
  if (u.username || u.password) return undefined;
  const local = u.hostname === "localhost";
  if (u.protocol === "https:" ? local || !u.hostname.includes(".") : !(u.protocol === "http:" && local && u.port)) return undefined;
  return `${u.origin}/`;
}

/**
 * D-core2-2g: where the next run of a chat works. The new order's own site (the model's reading of the order,
 * route_skill) wins over the chat's site: another host is a new site (its start page, its own tab), never the last
 * run's pinned tab. No site in the order, or the same host: the chat's site, as before.
 */
export function nextRunSite(
  cur: { site: string | null; newSite: boolean }, orderSite: string | null,
): { site: string | null; newSite: boolean } {
  if (cur.newSite || !orderSite) return cur;
  const here = cur.site ? siteHost(cur.site) : null;
  const there = siteHost(orderSite);
  if (!there) return cur;
  return here && sameSite(here, there) ? cur : { site: there, newSite: true };
}
