/**
 * D-rev21 (SPEC-5 A7, RN-1): the hard checks on the route_skill model answer. Pure (no DB, no `@/` imports): code
 * never trusts the model's pick. A skill is picked only when its id is in the real list, the order's site (the model's
 * reading of the order, never a word list) is one of the skill's sites, and the order's action is the skill's action.
 */
export const ROUTE_ACTIONS = ["send_message", "send_email", "pay", "play", "search", "fill_form", "download", "other"] as const;
export type RouteAction = (typeof ROUTE_ACTIONS)[number];

export type RouteSkillEntry = { id: string; agentId: string; name: string; agent: string; sites: string[]; params: string[] };
/** `previous_action`: the action of the chat's last order (D-rev26), `other` when none or unknown. */
export type RouteSkillOut = { skill_id: string; site: string; order_action: RouteAction; skill_action: RouteAction; previous_action: RouteAction };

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
 * The checked answer: the picked skill (or null), the order's site (or null) and `askApp`.
 * - The order names its site: the skill must be on it.
 * - D-rev26: it names none. On the chat's own site (`chatSite`) the skill is kept and the site stays none ("message
 *   husn saying hello" in a WhatsApp chat). Else the action decides: the skill that does it gives the site (its first
 *   site: a new site, its own tab), so "message chinnu saying hi" in a YouTube chat goes to WhatsApp.
 * - No skill, no site, and the order's action differs from the chat's last order's action (both known): `askApp`
 *   ("Which app should I use?"), so the order is never typed into another site's run. The same action (or search
 *   after play) goes on on the chat's site.
 */
const FOLLOWS: Partial<Record<RouteAction, readonly RouteAction[]>> = { play: ["search"], search: ["play"] };

export function checkRoutePick(
  out: RouteSkillOut, skills: readonly RouteSkillEntry[], chatSite?: string | null,
): { skill: RouteSkillEntry | null; site: string | null; askApp: boolean } {
  const site = orderHost(out.site);
  const chat = orderHost(chatSite);
  const s = skills.find((x) => x.id === out.skill_id);
  const acts = !!s && out.order_action !== "other" && out.order_action === out.skill_action;
  if (site) return { skill: acts && s!.sites.some((h) => sameHost(h, site)) ? s! : null, site, askApp: false };
  if (acts && chat && s!.sites.some((h) => sameHost(h, chat))) return { skill: s!, site: null, askApp: false };
  const other = acts ? orderHost(s!.sites[0]) : null;
  if (acts && other) return { skill: s!, site: other, askApp: false };
  const prev = out.previous_action, now = out.order_action;
  const askApp = !!chat && now !== "other" && prev !== "other" && now !== prev && !(FOLLOWS[prev] ?? []).includes(now);
  return { skill: null, site: null, askApp };
}
