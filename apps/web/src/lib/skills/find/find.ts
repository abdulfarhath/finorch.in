/**
 * FIND: the finder of a saved skill for an order, layers 1 and 2 (no AI call). Layer 3 is the existing route_skill call
 * (lib/route-skill.ts, now with the descriptions in its cached prefix and a confidence word); layer 4 is the ask card
 * (ask.ts). Cheapest first: the user's own past orders (order_phrasings), then the descriptions written at save. Code
 * decides every score (score.ts). Never a word list: the user's own picks and the description carry the other words.
 */
import type { Tx } from "@orchesh/db";
import type { RouteSkillEntry } from "../../route-skill-check";
import { loadPhrasings } from "./store";
import { DESCRIBED_MIN, PHRASING_MIN, decide, scoreDescriptions, scorePhrasings, type Scored } from "./score";
import { hostLabels, words } from "./text";

/** The finder's answer from the user's own list. `ask`: two skills fit about the same (the user is asked, no model call). */
export type Found =
  | { kind: "hit"; skill: RouteSkillEntry; layer: "phrasing" | "description"; score: number; exact: boolean }
  | { kind: "ask"; skill: RouteSkillEntry; second: RouteSkillEntry; layer: "phrasing" | "description" }
  | { kind: "none"; /** The best skill found below the bar (fed to the end card's update offer). */ near?: RouteSkillEntry };

/**
 * An order that names the site of ANOTHER skill ("on telegram") is not answered by a local layer: the model reads the site.
 * Words of a skill's hosts are compared with the order's words; no list of sites exists in code.
 */
function namesOtherSite(order: string, skill: RouteSkillEntry, list: readonly RouteSkillEntry[]): boolean {
  const w = new Set(words(order));
  const own = new Set(skill.sites.flatMap(hostLabels));
  return list.some((o) => o.id !== skill.id && o.sites.flatMap(hostLabels).some((l) => l.length >= 3 && w.has(l) && !own.has(l)));
}

/** Layer 1, then layer 2, over the user's saved skills (`list`: savedSkillList, with descriptions). */
export async function findLocal(tx: Tx, order: string, list: readonly RouteSkillEntry[]): Promise<Found> {
  if (!list.length || !words(order).length) return { kind: "none" };
  const byId = new Map(list.map((s) => [s.id, s]));
  const known = <T extends { subagentId: string }>(xs: readonly T[]) => xs.filter((x) => byId.has(x.subagentId));
  const run = (scored: Scored[], min: number): Found | null => {
    const d = decide(scored, min);
    if (d.kind === "none") return null;
    const top = byId.get(d.top.subagentId)!;
    if (d.kind === "ask") return { kind: "ask", skill: top, second: byId.get(d.second.subagentId)!, layer: d.top.layer };
    if (namesOtherSite(order, top, list)) return null;
    return { kind: "hit", skill: top, layer: d.top.layer, score: d.top.score, exact: d.top.exact };
  };
  const p = scorePhrasings(order, known(await loadPhrasings(tx)));
  const l1 = run(p, PHRASING_MIN);
  if (l1) return l1;
  const d = scoreDescriptions(order, list.filter((s) => s.description || s.examples?.length).map((s) => ({ subagentId: s.id, description: s.description ?? null, examples: s.examples ?? [] })));
  const l2 = run(d, DESCRIBED_MIN);
  if (l2) return l2;
  const best = [...p, ...d].sort((a, b) => b.score - a.score)[0];
  return { kind: "none", ...(best && best.score >= 0.5 && byId.get(best.subagentId) ? { near: byId.get(best.subagentId)! } : {}) };
}
