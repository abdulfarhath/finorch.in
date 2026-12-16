/**
 * loop 9.4 (SPEC-2 §2): what the router does with an order, without agent choice in the chat. A saved subagent
 * (approved + signed skill) that fits runs at once; one that fits but is not saved yet, or none, is a learning start
 * (`learn`, loop 9.5: no `teach` card, D-136); any other card the AI picks passes. The cards `agent_suggest`, `agent_create` and
 * `subagent_pick` are never emitted: several fitting subagents = the best keyword match runs (D-135).
 * Pure (no DB, no `@/` value imports) so root `tsx --test` runs it.
 */
import type { TemplateCardValue } from "@/components/templates/parse";
import { clip, keywordCandidates, keywordRoute, type KeywordCatalog } from "./orchestrator-keywords";

/** Card kinds the router never emits (SPEC-2 §2 "Agent choice in chat"). */
export const REMOVED_KINDS = ["agent_suggest", "agent_create", "subagent_pick"] as const;

export interface RouteCatalog extends KeywordCatalog {
  /** Latest approved + signed skill version per subagent (same filter as createRun). */
  versions: Map<string, number>;
}

/** A learning start for an order no saved subagent does (loop 9.5): the chat starts training after the site check. */
type LearnStart = { taskText: string; agentId?: string; startUrl?: string };

/** Run this saved subagent now, start learning, or post this card. */
export type RoutePick = { run: { subagentId: string; agentId: string } } | { learn: LearnStart } | { card: TemplateCardValue };

/**
 * Live run 13 (msg-send-l1): the run's goal is the order, and its values are read from it (order-values.ts). A cut at 200
 * characters ended the order at "email '[sess…": the message to send was never in the goal, the value reader took the cut
 * mark "…" as the message, the run typed "…" and said done. The goal keeps the whole order, up to the run's own goal cap.
 */
export const LEARN_GOAL_MAX = 500;
const learnStart = (taskText: string, agentId?: string | null, startUrl?: string): RoutePick => ({
  learn: { taskText: clip(taskText, LEARN_GOAL_MAX), ...(agentId ? { agentId } : {}), ...(startUrl ? { startUrl } : {}) },
});

/** A value tag of the user's (masked) order: a kept value's name or the kind of a hidden one ("[session.email]", "[hidden email]"). */
const VALUE_TAG = /\[(?:session\.[a-z0-9_]+|hidden [a-z][a-z ]{0,30})\]/g;

/**
 * Live run 8 (form-text-l3): the router's own task words ("fill Full Name "Test User" and the given email") dropped the
 * order's "[hidden email]", so the run did not know the order named an email and typed the PROFILE's (the form site refused it).
 * Every value tag of the order that the task words lost is put back after them (names and kinds only, never a value), so
 * the run reads what the order gave or hid. The task words are cut first so the tags always fit in `max`.
 */
export function withOrderTags(task: string, order: string, max = 200): string {
  const lost = [...new Set(order.match(VALUE_TAG) ?? [])].filter((t) => !task.includes(t));
  if (!lost.length) return clip(task, max);
  const tail = ` (the order gives ${lost.join(", ")})`;
  return `${clip(task, Math.max(20, max - tail.length))}${tail}`;
}

/**
 * Live run 13 (msg-send-l1): the router's task words were the order itself, cut at the card's 200 characters ("... Send the
 * message '…"): the words to send were lost. Task words that end in a cut mark the order does not have, or that are only the
 * start of the order, are a cut copy: the order's own words are the goal then (all its values stay readable).
 */
export function cutWords(task: string, order: string): boolean {
  const t = task.replace(/\s+/g, " ").trim(), o = order.replace(/\s+/g, " ").trim();
  if (/(?:…|\.\.\.)$/.test(t) && !/(?:…|\.\.\.)$/.test(o)) return true;
  return t.length < o.length && t.length >= 20 && o.toLowerCase().startsWith(t.toLowerCase());
}

/** Host labels that name no site ("www", a public suffix, a language prefix). */
const NOT_A_NAME = new Set(["www", "m", "en", "com", "org", "net", "in", "co", "io", "gov", "edu", "app", "dev"]);

/**
 * Live run 10 (article-open-l4 "charminar ka page kholo"): the router's own task words came from a model that reads the
 * user's saved skills ("T-Series channel page" on a video site), so they said "Open the Charminar channel page" and the site
 * pick opened a video site: a site the order never named. A site the router proposes is kept only when the USER'S OWN words
 * name it (its address, or a name label of its host as a word: "encyclopedia", "videos"); else the site is picked from
 * the user's own words (chat startTraining).
 */
export function siteInOwnWords(startUrl: string | undefined, own: string): boolean {
  if (!startUrl || !URL.canParse(startUrl)) return false;
  const host = new URL(startUrl).hostname.toLowerCase();
  const low = own.toLowerCase();
  if (low.includes(host) || low.includes(host.replace(/^www\./, ""))) return true;
  const words = new Set(low.split(/[^a-z0-9-]+/).filter((w) => w.length >= 3));
  return host.split(".").some((l) => l.length >= 3 && !NOT_A_NAME.has(l) && words.has(l));
}

const runnable = (cat: RouteCatalog, id: string) => cat.subagents.some((s) => s.id === id) && cat.versions.has(id);
const runOf = (cat: RouteCatalog, subagentId: string): RoutePick =>
  ({ run: { subagentId, agentId: cat.subagents.find((s) => s.id === subagentId)!.agentId } });

/** The 0-token route. null = not sure: the AI routes. */
export function keywordPick(cat: RouteCatalog, message: string): RoutePick | null {
  // A signed subagent that matches wins over an unsigned one (a draft, a seeded one with no steps yet): the same
  // order after save runs (A7) instead of learning again.
  const ready = keywordRoute({ agents: cat.agents, subagents: cat.subagents.filter((s) => runnable(cat, s.id)) }, message);
  if (ready) return runOf(cat, ready.s.id);
  const hit = keywordRoute(cat, message);
  if (hit) return runnable(cat, hit.s.id) ? runOf(cat, hit.s.id) : learnStart(message, hit.s.agentId);
  // Several saved ones fit (the old pick list): the best match, first in the list, runs.
  const many = keywordCandidates(cat, message).filter((x) => runnable(cat, x.s.id));
  return many.length >= 2 ? runOf(cat, many[0]!.s.id) : null;
}

/** Text card fields only server code may set (their buttons start or stop runs). */
const CODE_ONLY = ["known", "pick", "otherChat", "doneAsk", "buttons", "list", "extract"]; // #6: the list card is code only; #7: the extract card too

/**
 * The AI's card checked against the catalog (A-40): unknown or not-yet-signed subagents never run; an unknown agent
 * id is dropped; a removed kind becomes a run or a learning start.
 */
export function aiPick(cat: RouteCatalog, c: { t: string; v: number; data: unknown }, order: string, agentId?: string | null): RoutePick {
  const known = (id: string | undefined) => (id && cat.agents.some((a) => a.id === id) ? id : undefined);
  const d = (c.data ?? {}) as { taskText?: string; agentId?: string; subagentId?: string; startUrl?: string; options?: { subagentId: string }[] };
  const task = d.taskText && !cutWords(d.taskText, order) ? withOrderTags(d.taskText, order) : order;
  if (c.t === "agent_suggest") {
    return d.subagentId && runnable(cat, d.subagentId) ? runOf(cat, d.subagentId) : learnStart(task, known(d.agentId) ?? agentId);
  }
  if (c.t === "subagent_pick") {
    const ok = (d.options ?? []).find((o) => runnable(cat, o.subagentId));
    return ok ? runOf(cat, ok.subagentId) : learnStart(task, agentId);
  }
  if (c.t === "agent_create") return learnStart(task, agentId);
  if (c.t === "teach") return learnStart(task, known(d.agentId) ?? agentId, siteInOwnWords(d.startUrl, order) ? d.startUrl : undefined);
  // M5 D4 / M6 E4: the "I know this one" and the other-chat buttons are code-made only; an AI text card never carries them.
  if (c.t === "text" && c.data && typeof c.data === "object" && CODE_ONLY.some((k) => k in (c.data as object))) {
    const rest = Object.fromEntries(Object.entries(c.data as Record<string, unknown>).filter(([k]) => !CODE_ONLY.includes(k)));
    return { card: { ...c, data: rest } as TemplateCardValue };
  }
  return { card: c as TemplateCardValue };
}

/** Order actions of route_skill that ask for work on a site (`other` may be a question about FINORCH). */
const WORK_ACTIONS = new Set(["send_message", "send_email", "pay", "play", "search", "fill_form", "download", "extract"]);

/**
 * Live run 12 (order-form-submit-l1): the order "Open https://forms.example.test/order, fill ... then press 'Submit order'" came
 * after a saved "Pizza order entry" skill (fills the form, no Submit). route_skill picked no skill, and the orchestrator's
 * model answered with a `text` card that only talked about the saved skill; no run started. A `text` card is for a question
 * about FINORCH itself (orchestrator rule 6); an order to do work never ends in talk. Code decides from what it read of the
 * order, never from the card's words: it names a site address ("how many stars has code-host.test/x/y?" is work too), or it is
 * not a question (no closing "?") and route_skill read a work action. Then it is a learning start with the user's own words.
 */
export function talkedInsteadOfWork(card: { t: string }, order: string, o: { action?: string | null; hosts: readonly string[] }): boolean {
  if (card.t !== "text") return false;
  const words = order.trim();
  if (!words) return false;
  if (o.hosts.length > 0) return true;
  return !/\?\s*$/.test(words) && !!o.action && WORK_ACTIONS.has(o.action);
}

/** The learning start that replaces such a card: the user's own order words (the site is read from them at the start). */
export const learnFromOrder = (order: string, agentId?: string | null): RoutePick => learnStart(order, agentId);
