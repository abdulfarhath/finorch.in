/**
 * D-rev21 (SPEC-5 A7, RN-1): the hard checks on the route_skill model answer. Pure (no DB, no `@/` imports): code
 * never trusts the model's pick. A skill is picked only when its id is in the real list, the order's site (the model's
 * reading of the order, never a word list) is one of the skill's sites, and the order's action is the skill's action.
 */
import { REPEAT_MAX } from "./engine/extend-types";

export const ROUTE_ACTIONS = ["send_message", "send_email", "pay", "play", "search", "fill_form", "download", "extract", "other"] as const;
export type RouteAction = (typeof ROUTE_ACTIONS)[number];

export type RouteSkillEntry = {
  id: string; agentId: string; name: string; agent: string; sites: string[]; params: string[];
  /** FIND (layer 2): the one line and the ways to ask, written at save from labels only (skills.description / desc_examples). */
  description?: string; examples?: string[];
  /** EXT: the skill already declares a loop (it cannot be extended again; code reads it from the recipe). */
  repeats?: boolean;
  /** D-ext8: the saved recipe has an extract step (code reads it from the recipe). */
  extract?: boolean;
  /** L1: the version row and the labels text its meaning vector is made from (lib/skills/similar.ts). */
  skillId?: string; doc?: string;
};
/** EXT (lane X): how the order sits next to the picked skill: the same task, the skill plus more, or another task. */
export const ROUTE_FITS = ["same", "extends", "unrelated"] as const;
export type RouteFit = (typeof ROUTE_FITS)[number];
/** EXT: the kinds of "more" an order may ask for on top of a saved skill (a closed list; the model picks, code checks the shape). */
export const ROUTE_EXTRAS = ["repeat", "add_step", "other"] as const;
export type RouteExtra = (typeof ROUTE_EXTRAS)[number];

/** `fit`, `extra` and `repeat_count` are read as unknown: code checks their shape (checkFit), a bad one never fails the call. */
export type RouteSkillOut = { skill_id: string; site: string; order_action: RouteAction; skill_action: RouteAction; fit?: unknown; extra?: unknown; repeat_count?: unknown; confidence?: unknown };

/** FIND (layer 3): how sure the model is of its pick. A missing or unknown word counts as "high" (today's behaviour). */
export const ROUTE_CONFIDENCE = ["high", "medium", "low"] as const;
export type RouteConfidence = (typeof ROUTE_CONFIDENCE)[number];
export const checkConfidence = (c: unknown): RouteConfidence => ((ROUTE_CONFIDENCE as readonly unknown[]).includes(c) ? (c as RouteConfidence) : "high");

/**
 * EXT (lane X): the model's reading of how the order fits the skill, checked by shape only (no word lists):
 * an unknown or missing `fit` counts as "same" (today's behaviour); `extra` keeps only the enum kinds (once each, at most 3);
 * `repeat_count` must be a whole number from 1 to REPEAT_MAX, else it is dropped. A valid count adds the `repeat` kind.
 */
export function checkFit(out: Pick<RouteSkillOut, "fit" | "extra" | "repeat_count">): { fit: RouteFit; extra: RouteExtra[]; repeatCount?: number } {
  const said = (ROUTE_FITS as readonly unknown[]).includes(out.fit) ? (out.fit as RouteFit) : "same";
  const extra = [...new Set((Array.isArray(out.extra) ? out.extra : []).filter((x): x is RouteExtra => (ROUTE_EXTRAS as readonly unknown[]).includes(x)))].slice(0, 3);
  const n = out.repeat_count;
  const repeatCount = typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= REPEAT_MAX ? n : undefined;
  if (repeatCount !== undefined && !extra.includes("repeat")) extra.unshift("repeat");
  // A valid count asks for "N times": more than the skill does, even when the model said "same" (never over "unrelated").
  const fit = said === "same" && repeatCount !== undefined ? "extends" : said;
  return { fit, extra, ...(repeatCount !== undefined ? { repeatCount } : {}) };
}

/** A plain host name ("web.chat-app.test"), lower case, or null ("none", a URL with a path is cut to its host). */
export function orderHost(raw: string | null | undefined): string | null {
  let s = (raw ?? "").trim().toLowerCase();
  if (!s || s === "none") return null;
  if (URL.canParse(s)) s = new URL(s).hostname;
  s = s.replace(/^www\./, "").replace(/\.$/, "");
  return /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(s) ? s : null;
}

/** Same site: equal hosts, or one is a subdomain of the other (web.chat-app.test and chat-app.test). */
export const sameHost = (a: string, b: string) => {
  const x = a.replace(/^www\./, ""), y = b.replace(/^www\./, "");
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
};

/**
 * The checked answer: the picked skill (or null), the order's site (or null), the order's action and `askApp`.
 * - The order names its site: the skill must be on it.
 * - D-rev26/27: it names none. On the chat's own site (`chatSite`) the skill is kept and the site stays none ("message
 *   husn saying hello" in a chat app's chat). Else the ONE skill that does the action gives the site (its first site: a
 *   new site, its own tab), so "message chinnu saying hi" in a video site's chat goes to a chat app.
 * - No skill and no site, in a chat with a site: `askApp` ("Which app should I use?") unless the order's action is the
 *   chat's stored one (`prev`, kept with the chat's last run; play and search follow each other). An unclear action or
 *   no stored action asks too: the order is never typed into another site's run on a guess.
 */
const FOLLOWS: Partial<Record<RouteAction, readonly RouteAction[]>> = { play: ["search"], search: ["play"] };

export function checkRoutePick(
  out: RouteSkillOut, skills: readonly RouteSkillEntry[], chatSite?: string | null, prev?: RouteAction | null,
): { skill: RouteSkillEntry | null; site: string | null; action: RouteAction; askApp: boolean; fit?: RouteFit; extra?: RouteExtra[]; repeatCount?: number } {
  const site = orderHost(out.site);
  const chat = orderHost(chatSite);
  const action = out.order_action;
  const f = checkFit(out);
  // EXT: "unrelated" = the model says the skill is for another task: no pick (the order learns, as with no skill).
  const s = f.fit === "unrelated" ? undefined : skills.find((x) => x.id === out.skill_id);
  const r = <T extends { skill: RouteSkillEntry | null }>(x: T) => (x.skill ? { ...x, fit: f.fit, extra: f.extra, ...(f.repeatCount !== undefined ? { repeatCount: f.repeatCount } : {}) } : x);
  // D-ext8: a skill whose saved recipe HAS an extract step (a code fact, `RouteSkillEntry.extract`) is picked for an order
  // read as `extract` or `download` (an export order may be read either way). Any other skill keeps the strict match, so a
  // site's own PDF download skill is never picked for a table copy, nor the other way round.
  const fileTask = (a: string) => a === "extract" || a === "download";
  const acts = !!s && action !== "other" && (action === out.skill_action || (!!s.extract && fileTask(action) && fileTask(out.skill_action)));
  if (site) return r({ skill: acts && s!.sites.some((h) => sameHost(h, site)) ? s! : null, site, action, askApp: false });
  if (acts && chat && s!.sites.some((h) => sameHost(h, chat))) return r({ skill: s!, site: null, action, askApp: false });
  const same = !!prev && prev !== "other" && action !== "other" && (action === prev || (FOLLOWS[prev] ?? []).includes(action));
  // D-rev28: the chat's own action with no site named ("play the next one" in a video site's chat) stays on the chat's
  // site, before a skill of another site that does the same action (a Spotify skill) is considered.
  if (chat && same) return r({ skill: null, site: null, action, askApp: false });
  const other = acts ? orderHost(s!.sites[0]) : null;
  if (acts && other) return r({ skill: s!, site: other, action, askApp: false });
  return r({ skill: null, site: null, action, askApp: !!chat });
}

/**
 * D-rev28: words for a live run, read by the brain as a task (`now`), against the run's stored order action (`prev`):
 * the same task (or search after play), another task (an order), or unknown (no stored action, or an unclear one).
 */
export function sameTaskOf(prev: RouteAction | null, now: RouteAction | null): "same_task" | "order" | "unknown" {
  if (!prev || prev === "other" || !now || now === "other") return "unknown";
  // D-ext8: while an EXTRACT run is live, words the brain reads as `download` ("make it csv") are the same task. Not the other
  // way: a site-download run does not take a table copy as its own task.
  if (prev === "extract" && now === "download") return "same_task";
  return now === prev || (FOLLOWS[prev] ?? []).includes(now) ? "same_task" : "order";
}

/**
 * CORE3 A3c: [for this task] was pressed on this run. Only `unknown` may become `same_task`, and with no stored action
 * (`prev` null) only when the words' action is unclear too: a clear action with nothing to compare it to stays asked
 * about, never silently given to the run. `order` is never changed.
 */
export function sameTaskRemembered(v: "same_task" | "order" | "unknown", prev: RouteAction | null, now: RouteAction | null, ok: boolean): "same_task" | "order" | "unknown" {
  if (!ok || v !== "unknown") return v;
  if (!prev && now && now !== "other") return "unknown";
  return "same_task";
}

/**
 * D-choices R4 (incident 01a25e4a: "click on private" while the run waited got the which-task question, then nothing):
 * while the run WAITS FOR THE OWNER (a stuck step, a question, their turn), words that name no other site and no task
 * of their own are for that run. Only `unknown` changes; another site or another task (`order`) never does, and a clear
 * task of its own with nothing to compare it to stays asked about.
 */
export function sameTaskAtWait(v: "same_task" | "order" | "unknown", now: RouteAction | null, o: { waiting: boolean; siteNamed: boolean }): "same_task" | "order" | "unknown" {
  if (v !== "unknown" || !o.waiting || o.siteNamed) return v;
  return !now || now === "other" ? "same_task" : v;
}

/** The words of a host a user may say: its labels without "www", "web", "m" and the last one (videos, music, chatapp). */
const hostWords = (h: string) => h.split(".").slice(0, -1).filter((l) => !["www", "web", "m"].includes(l));
const squash = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * D-rev32 (3): the brain's `site` against the live run's site. A host, or a name the app knows from its hosts
 * ("ChatApp" = web.chat-app.test, "Videos Music" = music.videos.test): `same` / `other`. A name the app cannot place:
 * `unknown` (the user is asked; never skipped). None named, or the run has no site: `none` (the action decides).
 */
export function siteVerdict(said: string | null | undefined, here: string | null, known: readonly string[]): "same" | "other" | "unknown" | "none" {
  if (!said?.trim() || !here) return "none";
  const named = orderHost(said);
  if (named) return sameHost(named, here) ? "same" : "other";
  const want = squash(said);
  const hits = [here, ...known].filter((h) => {
    const w = hostWords(h);
    return w.some((l) => l === want) || squash(w.slice().reverse().join("")) === want || squash(w.join("")) === want;
  });
  if (!hits.length) return "unknown";
  return hits.some((h) => sameHost(h, here)) ? "same" : "other";
}

/** The name a user says for a host: the label before its public suffix ("videos" of music.videos.test, "chatapp" of web.chat-app.test, "incometax" of incometax.gov.in). */
const siteNameOf = (h: string) => {
  const l = h.split(".");
  const i = l.length >= 3 && l[l.length - 1]!.length === 2 && l[l.length - 2]!.length <= 3 ? l.length - 3 : l.length - 2;
  return l[i] ?? "";
};

/**
 * Owner 15 Dec (bug 3: "search <song> on a video site and play it" went to the open chat app run as a steer and the video site was
 * searched for that run's message): the user's OWN words name a site the app knows (a host, or its name as a whole word:
 * "videos" for videos.test) that is none of the run's hosts. Returns that host, or null. A site the words name next to the
 * run's own site ("send the videos link on chatapp") is not another task: null. Hosts come from the app's site rules and
 * the run (no word list); a name under 4 letters ("gst", "mca") is too often a plain word and is not read.
 */
export function wordsNameOtherSite(words: string, runHosts: readonly (string | null | undefined)[], known: readonly string[]): string | null {
  const here = runHosts.map((h) => orderHost(h)).filter((h): h is string => !!h);
  if (!here.length || !words.trim()) return null;
  const lower = words.toLowerCase();
  const tokens = new Set(lower.split(/[\s,;!?()"'<>]+/).map((t) => t.replace(/^www\./, "").replace(/\.$/, "")).filter(Boolean));
  const names = new Set(lower.split(/[^a-z0-9]+/).filter(Boolean));
  const said = (h: string) => {
    const n = siteNameOf(h);
    return tokens.has(h) || (n.length >= 4 && names.has(n));
  };
  const hosts = [...new Set(known.map((k) => orderHost(k)).filter((h): h is string => !!h))];
  if (here.some(said) || hosts.some((h) => here.some((x) => sameHost(x, h)) && said(h))) return null;
  for (const h of hosts) if (!here.some((x) => sameHost(x, h)) && said(h)) return h;
  return null;
}

/**
 * D-rev28 + owner 15 Dec: are words for the live run the same task? Pure (the chat's `sameTask` reads the facts). The
 * brain's `site` first (D-rev32: another site is a new order, a name the app cannot place is asked about). When the brain
 * named none, the user's OWN words are read for a known site that is none of the run's (`wordsNameOtherSite`): a new order,
 * never a steer. Then the actions (sameTaskOf), [for this task] (sameTaskRemembered) and the owner wait (sameTaskAtWait).
 */
export function sameTaskFor(i: {
  said: { action?: string; site?: string; waiting?: boolean; words?: string };
  /** The chat task's site as a host (or null). */
  here: string | null;
  /** The live run's own hosts (its start page and the sites it opened). */
  runHosts: readonly string[];
  /** Hosts the app knows (the user's site rules). */
  known: readonly string[];
  prev: RouteAction | null;
  /** [for this task] was pressed on the run. */
  ok: boolean;
}): "same_task" | "order" | "unknown" {
  const { said } = i;
  const site = siteVerdict(said.site, i.here, said.site && !orderHost(said.site) ? i.known : []);
  if (site === "other") return "order";
  if (site === "unknown") return "unknown";
  if (site === "none" && said.words && wordsNameOtherSite(said.words, [i.here, ...i.runHosts], i.known)) return "order";
  const now = said.action && (ROUTE_ACTIONS as readonly string[]).includes(said.action) ? (said.action as RouteAction) : null;
  // CORE3 A3b: [for this task] only answers the question; another action still starts a new order (D-rev28).
  const v = sameTaskOf(i.prev, now);
  // D-choices R4: at an owner wait, words naming no other site (site "none" / "same") and no task of their own are the run's.
  return sameTaskAtWait(sameTaskRemembered(v, i.prev, now, i.ok), now, { waiting: said.waiting === true, siteNamed: site !== "none" && site !== "same" });
}
