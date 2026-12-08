/**
 * D-rev21 (SPEC-5 A7, RN-1): "which saved skill does this order?" is the model's choice, not a word list. ONE small-model
 * call (`prompts/system/route-skill.md`, purpose `route`, code-built forced tool `route_skill`, one ai_usage row).
 * Input: the order (the user's own words, PII-scanned when it entered the chat), the user's saved skills (id, name,
 * agent, sites, param NAMES: never a value) and the allowed hosts. Output: a skill id or none, the order's site, and the
 * action of the order and of the skill. Code checks it all (route-skill-check.ts) and decides.
 */
import { AiError, call, type CodeTool } from "@orchesh/ai-proxy";
import { agents, and, desc, eq, isNotNull, loadVerifiedSkill, rules, skills, subagents, type Tx } from "@orchesh/db";
import { zAiPurpose } from "@orchesh/shared";
import { z } from "zod";
import { checkConfidence, checkRoutePick, ROUTE_ACTIONS, ROUTE_CONFIDENCE, ROUTE_EXTRAS, ROUTE_FITS, type RouteAction, type RouteExtra, type RouteFit, type RouteSkillEntry } from "./route-skill-check";
import { REPEAT_MAX } from "./engine/extend-types";
import { cleanHost, extractHosts } from "./site-check";
import { skillOrderAction } from "./order-action";
import { describeMissing } from "./skills/find/describe";
import { findLocal } from "./skills/find/find";
import { quoted } from "./skills/find/text";

/** Saved skills listed at most (the newest first). */
const MAX_SKILLS = 30;

const tool = (ids: string[]): CodeTool => ({
  name: "route_skill",
  description: "The one saved skill that does this order (or none), the order's site and the two actions.",
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["skill_id", "site", "order_action", "skill_action", "fit"],
    properties: {
      skill_id: { type: "string", enum: [...ids, "none"] },
      site: { type: "string", maxLength: 253 },
      order_action: { type: "string", enum: [...ROUTE_ACTIONS] },
      skill_action: { type: "string", enum: [...ROUTE_ACTIONS] },
      fit: { type: "string", enum: [...ROUTE_FITS], description: "same: the skill does exactly this order. extends: the skill does it and the order asks for more. unrelated: another task." },
      extra: { type: "array", maxItems: 3, items: { type: "string", enum: [...ROUTE_EXTRAS] }, description: "extends: the kinds of more the order asks for." },
      repeat_count: { type: "integer", minimum: 1, maximum: REPEAT_MAX, description: "extra repeat: how many times, as the order says it." },
      confidence: { type: "string", enum: [...ROUTE_CONFIDENCE], description: "high: the order plainly asks for this skill's task. medium: probably, or another fits as well. low: a guess." },
    },
  },
});
const zOut = z.object({
  skill_id: z.string().max(80), site: z.string().max(253), order_action: z.enum(ROUTE_ACTIONS), skill_action: z.enum(ROUTE_ACTIONS),
  // EXT: loose on purpose: code checks the shape (checkFit); a bad answer counts as "same", it never fails the call.
  fit: z.unknown().optional(), extra: z.unknown().optional(), repeat_count: z.unknown().optional(),
  confidence: z.unknown().optional(), // FIND: loose too; a missing or bad word counts as "high" (checkConfidence)
});

/** The user's saved (approved, signed, verified) skills: id, name, agent, sites, param names. RLS: the caller's own. */
export async function savedSkillList(tx: Tx): Promise<RouteSkillEntry[]> {
  const rows = await tx.select({ id: subagents.id, name: subagents.name, agentId: subagents.agentId, agent: agents.name, skillId: skills.id, description: skills.description, examples: skills.descExamples })
    .from(subagents).innerJoin(agents, eq(agents.id, subagents.agentId))
    .innerJoin(skills, and(eq(skills.subagentId, subagents.id), eq(skills.status, "approved"), isNotNull(skills.approvedAt), isNotNull(skills.kmsSignature)))
    .orderBy(desc(skills.version), desc(skills.createdAt));
  const out: RouteSkillEntry[] = [];
  for (const r of rows) {
    if (out.length >= MAX_SKILLS || out.some((o) => o.id === r.id)) continue; // the newest version of each
    try {
      const recipe = await tx.transaction(async (sp) => (await loadVerifiedSkill(sp, r.skillId)).recipe);
      const sites = recipe.domains.map(cleanHost).filter((h): h is string => h !== null);
      const params = [...new Set(recipe.steps.map((s) => ("value" in s ? s.value : undefined)).filter((v): v is string => !!v && v !== "UNBOUND"))];
      out.push({
        id: r.id, agentId: r.agentId, name: r.name, agent: r.agent, sites, params, ...(recipe.repeat ? { repeats: true } : {}),
        ...(r.description ? { description: r.description, examples: r.examples } : {}),
      });
    } catch { /* a skill that does not verify is not offered */ }
  }
  return out;
}

/** `failed`: the model call failed (D-rev27: a site-less order is then asked about, never continued on a guess). */
export type RouteSkillResult = {
  skill: RouteSkillEntry | null; site: string | null; action?: RouteAction; askApp?: boolean; failed?: true;
  /** EXT: how the order fits the picked skill (checked by code). `extends` offers the extend card. */
  fit?: RouteFit; extra?: RouteExtra[]; repeatCount?: number;
  /** FIND: which layer answered: the user's past orders, the description written at save, or the model (layer 3). */
  layer?: "phrasing" | "description" | "ai";
  /**
   * FIND (layer 4): the finder is not sure (or two skills fit about the same): the user is asked ("Use <candidate>?"). No skill is
   * picked (`skill` is null). `list` = the user's saved skills for [Other skill]; `second` = the runner-up when the margin was too small.
   */
  ask?: { candidate: RouteSkillEntry; second?: RouteSkillEntry; list: RouteSkillEntry[] };
};

/** An order action that a saved skill does (the newest run's, kept with the run), or null when the skill has none yet. */
async function actionOf(tx: Tx, skillId: string): Promise<RouteAction | null> {
  const a = await skillOrderAction(tx, skillId);
  return a && (ROUTE_ACTIONS as readonly string[]).includes(a) ? (a as RouteAction) : null;
}

/**
 * FIND: layers 1 and 2 (no model call): the user's past orders, then the description written at save. A hit goes through the SAME
 * code check as the model's pick (checkRoutePick: the skill's site, the chat's site, the action), so a local answer is never
 * looser than the model's. Null: no local answer (or the check refused it): layer 3.
 */
async function routeLocal(
  tx: Tx, text: string, list: RouteSkillEntry[], o: { chatSite?: string | null; prev?: RouteAction | null },
): Promise<RouteSkillResult | null> {
  const f = await findLocal(tx, text, list);
  if (f.kind === "none") return null;
  // shortcut: a local hit is checked with the skill's own action as the order's action — upgrade: store order_action on order_phrasings and compare it
  const action = await actionOf(tx, f.skill.id);
  if (f.kind === "ask") return { skill: null, site: null, ...(action ? { action } : {}), layer: f.layer, ask: { candidate: f.skill, second: f.second, list } };
  if (!action) return null; // a skill with no stored action cannot be checked here: the model reads the order
  // An order that names a site by address ("on web.telegram.org") is held to it: the skill must be on that host (as the model's pick is).
  const named = extractHosts(text)[0] ?? "none";
  const r = checkRoutePick({ skill_id: f.skill.id, site: named, order_action: action, skill_action: action }, list, o.chatSite, o.prev);
  return r.skill ? { ...r, layer: f.layer } : null;
}

/** One call. No skill and `needSite` false: no call (nothing to pick). An AI failure: no pick, no site. */
export async function routeSkill(
  tx: Tx, ctx: { userId: string; sessionId?: string }, order: string, o: { needSite?: boolean; chatSite?: string | null; prev?: RouteAction | null } = {},
): Promise<RouteSkillResult> {
  const text = order.replace(/\s+/g, " ").trim().slice(0, 500);
  let list = await savedSkillList(tx);
  if (!text || (!list.length && !o.needSite)) return { skill: null, site: null };
  const local = list.length ? await routeLocal(tx, text, list, o) : null;
  if (local) return local;
  // FIND: skills saved before descriptions existed are described the first time the model is given the list.
  if (list.some((s) => !s.description) && (await describeMissing(tx, ctx)) > 0) list = await savedSkillList(tx);
  const allowed = await tx.selectDistinct({ domain: rules.domain }).from(rules).where(and(eq(rules.verdict, "allow"), isNotNull(rules.approvedAt)));
  const q = (s: string) => quoted(s, 80); // data, never a tag: `<` and `>` are escaped
  const skillsVar = list.map((s) => `- id=${s.id} name=${q(s.name)} agent=${q(s.agent)} sites: ${s.sites.join(", ") || "-"}; params: ${s.params.map((p) => p.replace(/[<>]/g, "")).join(", ") || "-"}${s.description ? `; does: ${q(s.description.slice(0, 140))}` : ""}`).join("\n") || "(none)";
  try {
    const { output } = await call(
      { purpose: zAiPurpose.enum.route, prompt: "route-skill", schema: zOut, tool: tool(list.map((s) => s.id)), vars: {
        order: text, skills: skillsVar, sites: allowed.map((r) => r.domain).slice(0, 40).join(", ") || "(none)",
      } },
      { tx, userId: ctx.userId, ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}) },
    );
    const r = checkRoutePick(output, list, o.chatSite, o.prev); // D-rev27: the chat's stored action, never sent to the model
    // FIND (layer 4): a pick the model is not sure of is asked about, never run (the code-checked skill is the candidate).
    if (r.skill && checkConfidence(output.confidence) !== "high") {
      return { skill: null, site: r.site, action: r.action, layer: "ai", ask: { candidate: r.skill, list } };
    }
    return { ...r, ...(r.skill ? { layer: "ai" as const } : {}) };
  } catch (e) {
    if (e instanceof AiError) return { skill: null, site: null, failed: true }; // the ai_usage row stays in the caller's tx
    throw e;
  }
}
