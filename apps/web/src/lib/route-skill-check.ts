/**
 * D-rev21 (SPEC-5 A7, RN-1): the hard checks on the route_skill model answer. Pure (no DB, no `@/` imports): code
 * never trusts the model's pick. A skill is picked only when its id is in the real list, the order's site (the model's
 * reading of the order, never a word list) is one of the skill's sites, and the order's action is the skill's action.
 */
export const ROUTE_ACTIONS = ["send_message", "send_email", "pay", "play", "search", "fill_form", "download", "other"] as const;
export type RouteAction = (typeof ROUTE_ACTIONS)[number];

export type RouteSkillEntry = { id: string; agentId: string; name: string; agent: string; sites: string[]; params: string[] };
export type RouteSkillOut = { skill_id: string; site: string; order_action: RouteAction; skill_action: RouteAction };

/** A plain host name ("web.whatsapp.com"), lower case, or null ("none", a URL with a path is cut to its host). */
export function orderHost(raw: string | null | undefined): string | null {
  let s = (raw ?? "").trim().toLowerCase();
  if (!s || s === "none") return null;
  if (URL.canParse(s)) s = new URL(s).hostname;
  s = s.replace(/^www\./, "").replace(/\.$/, "");
  return /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(s) ? s : null;
}

/** Same site: equal hosts, or one is a subdomain of the other (web.whatsapp.com and whatsapp.com). */
export const sameHost = (a: string, b: string) => {
  const x = a.replace(/^www\./, ""), y = b.replace(/^www\./, "");
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
};

/**
 * The checked answer: the picked skill (or null), the order's site (or null), the order's action and `askApp`.
 * - The order names its site: the skill must be on it.
 * - D-rev26/27: it names none. On the chat's own site (`chatSite`) the skill is kept and the site stays none ("message
 *   husn saying hello" in a WhatsApp chat). Else the ONE skill that does the action gives the site (its first site: a
 *   new site, its own tab), so "message chinnu saying hi" in a YouTube chat goes to WhatsApp.
 * - No skill and no site, in a chat with a site: `askApp` ("Which app should I use?") unless the order's action is the
 *   chat's stored one (`prev`, kept with the chat's last run; play and search follow each other). An unclear action or
 *   no stored action asks too: the order is never typed into another site's run on a guess.
 */
const FOLLOWS: Partial<Record<RouteAction, readonly RouteAction[]>> = { play: ["search"], search: ["play"] };

export function checkRoutePick(
  out: RouteSkillOut, skills: readonly RouteSkillEntry[], chatSite?: string | null, prev?: RouteAction | null,
): { skill: RouteSkillEntry | null; site: string | null; action: RouteAction; askApp: boolean } {
  const site = orderHost(out.site);
  const chat = orderHost(chatSite);
  const action = out.order_action;
  const s = skills.find((x) => x.id === out.skill_id);
  const acts = !!s && action !== "other" && action === out.skill_action;
  if (site) return { skill: acts && s!.sites.some((h) => sameHost(h, site)) ? s! : null, site, action, askApp: false };
  if (acts && chat && s!.sites.some((h) => sameHost(h, chat))) return { skill: s!, site: null, action, askApp: false };
  const same = !!prev && prev !== "other" && action !== "other" && (action === prev || (FOLLOWS[prev] ?? []).includes(action));
  // D-rev28: the chat's own action with no site named ("play the next one" in a YouTube chat) stays on the chat's
  // site, before a skill of another site that does the same action (a Spotify skill) is considered.
  if (chat && same) return { skill: null, site: null, action, askApp: false };
  const other = acts ? orderHost(s!.sites[0]) : null;
  if (acts && other) return { skill: s!, site: other, action, askApp: false };
  return { skill: null, site: null, action, askApp: !!chat };
}

/**
 * D-rev28: words for a live run, read by the brain as a task (`now`), against the run's stored order action (`prev`):
 * the same task (or search after play), another task (an order), or unknown (no stored action, or an unclear one).
 */
export function sameTaskOf(prev: RouteAction | null, now: RouteAction | null): "same_task" | "order" | "unknown" {
  if (!prev || prev === "other" || !now || now === "other") return "unknown";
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

/** The words of a host a user may say: its labels without "www", "web", "m" and the last one (youtube, music, whatsapp). */
const hostWords = (h: string) => h.split(".").slice(0, -1).filter((l) => !["www", "web", "m"].includes(l));
const squash = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * D-rev32 (3): the brain's `site` against the live run's site. A host, or a name the app knows from its hosts
 * ("WhatsApp" = web.whatsapp.com, "YouTube Music" = music.youtube.com): `same` / `other`. A name the app cannot place:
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
