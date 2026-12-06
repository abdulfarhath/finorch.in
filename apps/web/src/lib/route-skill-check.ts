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
 * The checked answer: the picked skill (or null) and the order's site (or null). `chatSite`: the chat's own site, used
 * for the site check only when the order names none ("message husn saying hello" in a WhatsApp chat).
 */
export function checkRoutePick(
  out: RouteSkillOut, skills: readonly RouteSkillEntry[], chatSite?: string | null,
): { skill: RouteSkillEntry | null; site: string | null } {
  const site = orderHost(out.site);
  const where = site ?? orderHost(chatSite);
  const s = skills.find((x) => x.id === out.skill_id);
  const ok = !!s && !!where && s.sites.some((h) => sameHost(h, where))
    && out.order_action !== "other" && out.order_action === out.skill_action;
  return { skill: ok ? s : null, site };
}
