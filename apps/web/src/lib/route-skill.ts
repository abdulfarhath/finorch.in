/**
 * D-rev21 (SPEC-5 A7, RN-1): "which saved skill does this order?" is the model's choice, not a word list. ONE small-model
 * call (`prompts/system/route-skill.md`, purpose `route`, code-built forced tool `route_skill`, one ai_usage row).
 * Input: the order (the user's own words, PII-scanned when it entered the chat), the user's saved skills (id, name,
 * agent, sites, param NAMES: never a value) and the allowed hosts. Output: a skill id or none, the order's site, and the
 * action of the order and of the skill. Code checks it all (route-skill-check.ts) and decides.
 */
import { AiError, call, scanPii, type CodeTool } from "@orchesh/ai-proxy";
import { modelOpt } from "./ai/models";
import { SHEET_MIMES } from "./list/sheet-mimes";
import { agents, and, desc, eq, inArray, isNotNull, isNull, loadVerifiedSkill, rules, sessionFiles, skills, subagents, type Tx } from "@orchesh/db";
import { zAiPurpose } from "@orchesh/shared";
import { z } from "zod";
import { checkConfidence, checkRoutePick, orderHost, sameHost, ROUTE_ACTIONS, ROUTE_CONFIDENCE, ROUTE_EXTRAS, ROUTE_FITS, type RouteAction, type RouteExtra, type RouteFit, type RouteSkillEntry } from "./route-skill-check";
import { REPEAT_MAX } from "./engine/extend-types";
import { cleanHost, extractHosts } from "./site-check";
import { skillOrderAction } from "./order-action";
import { describeMissing } from "./skills/find/describe";
import { findLocal, type Found } from "./skills/find/find";
import { quoted } from "./skills/find/text";
import { likelyFor, skillDoc, textsOf } from "./skills/similar";

/** Saved skills listed at most (the newest first). */
const MAX_SKILLS = 30;

const tool = (ids: string[], sheets: string[] = []): CodeTool => ({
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
      // #6 loop over a list: a structured field, chosen by the model (no word list): the order asks to do the task once per row of a sheet.
      each_row: { type: "string", enum: [...sheets, "upload", "none"], description: "The order asks to do the task once for each row of a sheet: the key of that sheet in <sheets>; \"upload\" when the sheet it names is not in <sheets>; \"none\" otherwise." },
    },
  },
});
const zOut = z.object({
  skill_id: z.string().max(80), site: z.string().max(253), order_action: z.enum(ROUTE_ACTIONS), skill_action: z.enum(ROUTE_ACTIONS),
  // EXT: loose on purpose: code checks the shape (checkFit); a bad answer counts as "same", it never fails the call.
  fit: z.unknown().optional(), extra: z.unknown().optional(), repeat_count: z.unknown().optional(), each_row: z.unknown().optional(),
  confidence: z.unknown().optional(), // FIND: loose too; a missing or bad word counts as "high" (checkConfidence)
});

/** The user's saved (approved, signed, verified) skills: id, name, agent, sites, param names. RLS: the caller's own. */
export async function savedSkillList(tx: Tx): Promise<RouteSkillEntry[]> {
  const rows = await tx.select({ id: subagents.id, name: subagents.name, agentId: subagents.agentId, agent: agents.name, skillId: skills.id, description: skills.description, examples: skills.descExamples })
    .from(subagents).innerJoin(agents, eq(agents.id, subagents.agentId))
    .innerJoin(skills, and(eq(skills.subagentId, subagents.id), eq(skills.status, "approved"), isNotNull(skills.approvedAt), isNotNull(skills.kmsSignature)))
    .where(isNull(subagents.mergedInto)) // a skill merged into another is retired: never offered (round 2, MED-2)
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
        ...(recipe.steps.some((x) => x.extract) ? { extract: true } : {}),
        ...(r.description ? { description: r.description, examples: r.examples } : {}),
        skillId: r.skillId, doc: skillDoc({ name: r.name, sites, steps: recipe.steps }),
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
  /** #6: the order asks to run the picked skill once per row of this stored sheet (a session file id of this user), or of a sheet not attached yet. */
  eachRow?: { fileId: string } | "upload";
};

/** An order action that a saved skill does (the newest run's, kept with the run), or null when the skill has none yet. */
async function actionOf(tx: Tx, skillId: string): Promise<RouteAction | null> {
  const a = await skillOrderAction(tx, skillId);
  return a && (ROUTE_ACTIONS as readonly string[]).includes(a) ? (a as RouteAction) : null;
}

/**
 * FIND (review round 2, MED-1) the model failed. A local hit (layers 1 and 2) is then only ASKED about ("Use X?"), never run:
 * code has no order action to compare, so the user decides. The skill must still fit the site the order names, or the chat's.
 */
function localAskOnFailure(f: Found, text: string, list: RouteSkillEntry[], chatSite?: string | null): RouteSkillResult | null {
  if (f.kind === "none") return null;
  const named = orderHost(extractHosts(text)[0]);
  const chat = orderHost(chatSite);
  const fits = (s: RouteSkillEntry) => (named ? s.sites.some((h) => sameHost(h, named)) : !chat || s.sites.some((h) => sameHost(h, chat)));
  if (!fits(f.skill)) return null;
  return { skill: null, site: null, layer: f.layer, ask: { candidate: f.skill, ...(f.kind === "ask" && fits(f.second) ? { second: f.second } : {}), list } };
}

/** #6: the user's stored sheets (CSV / XLSX session files, RLS: own only), newest first, as model keys s1..sN. Names only, PII-scanned. */
export async function sheetKeys(tx: Tx): Promise<{ key: string; fileId: string; name: string }[]> {
  const rows = await tx.select({ id: sessionFiles.id, fileName: sessionFiles.fileName }).from(sessionFiles)
    .where(inArray(sessionFiles.mime, [...SHEET_MIMES])).orderBy(desc(sessionFiles.createdAt)).limit(MAX_SHEETS);
  return rows.map((r, i) => ({ key: `s${i + 1}`, fileId: r.id, name: scanPii([r.fileName]).length ? `sheet ${i + 1}` : r.fileName.slice(0, 80) }));
}

/** #6: the model's `each_row` checked by code: a listed key (its file id), "upload", or nothing. */
export function eachRowOf(raw: unknown, sheets: readonly { key: string; fileId: string }[]): RouteSkillResult["eachRow"] {
  if (raw === "upload") return "upload";
  const s = typeof raw === "string" ? sheets.find((x) => x.key === raw) : undefined;
  return s ? { fileId: s.fileId } : undefined;
}
const MAX_SHEETS = 10;

/** One call. No skill and `needSite` false: no call (nothing to pick). An AI failure: no pick, no site. */
export async function routeSkill(
  tx: Tx, ctx: { userId: string; sessionId?: string }, order: string, o: { needSite?: boolean; chatSite?: string | null; prev?: RouteAction | null } = {},
): Promise<RouteSkillResult> {
  const text = order.replace(/\s+/g, " ").trim().slice(0, 500);
  let list = await savedSkillList(tx);
  if (!text || (!list.length && !o.needSite)) return { skill: null, site: null };
  // FIND: skills saved before descriptions existed are described the first time the list is read (layer 2 reads them).
  if (list.some((s) => !s.description) && (await describeMissing(tx, ctx)) > 0) list = await savedSkillList(tx);
  // Layers 1 and 2 only RANK: they say which skill the order probably means. The model below always reads the order too (its action,
  // fit and count are what checkRoutePick holds a replay to), so a local hit never starts or offers a run by itself.
  const local: Found = list.length ? await findLocal(tx, text, list) : { kind: "none" };
  const allowed = await tx.selectDistinct({ domain: rules.domain }).from(rules).where(and(eq(rules.verdict, "allow"), isNotNull(rules.approvedAt)));
  const q = (s: string) => quoted(s, 80); // data, never a tag: `<` and `>` are escaped
  // L1: by meaning. In a savepoint: a failing vector write is only a missing hint, never a failed order.
  const nearList = await tx.transaction((sp) => likelyFor(sp, ctx.userId, text, textsOf(list)))
    .catch((e) => { console.warn(`[learn] likelyFor skipped: ${e instanceof Error ? e.message.slice(0, 120) : "error"}`); return []; });
  const near = new Map(nearList.map((n) => [n.id, n.score]));
  const sheets = list.length ? await sheetKeys(tx) : [];
  const skillsVar = list.map((s) => `- id=${s.id} name=${q(s.name)} agent=${q(s.agent)} sites: ${s.sites.join(", ") || "-"}; params: ${s.params.map((p) => p.replace(/[<>]/g, "")).join(", ") || "-"}${s.description ? `; does: ${q(s.description.slice(0, 140))}` : ""}${near.has(s.id) ? "; likely-same-meaning: yes" : ""}`).join("\n") || "(none)";
  try {
    const { output } = await call(
      { purpose: zAiPurpose.enum.route, prompt: "route-skill", schema: zOut, ...modelOpt("route"), tool: tool(list.map((s) => s.id), sheets.map((x) => x.key)), vars: {
        order: text, skills: skillsVar, sites: allowed.map((r) => r.domain).slice(0, 40).join(", ") || "(none)",
        sheets: sheets.map((x) => `- ${x.key} = ${quoted(x.name, 80)}`).join("\n") || "(none)",
      } },
      { tx, userId: ctx.userId, ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}) },
    );
    // #6: `each_row` rides only a picked skill (never an ask card; shortcut: the ask card does not carry it).
    const withRows = (x: RouteSkillResult): RouteSkillResult => { const e = x.skill ? eachRowOf(output.each_row, sheets) : undefined; return e ? { ...x, eachRow: e } : x; };
    let r = checkRoutePick(output, list, o.chatSite, o.prev); // D-rev27: the chat's stored action, never sent to the model
    // The user's OWN earlier pick for these words (layer 1) may replace the model's pick only where the model is weak: its pick was
    // refused by checkRoutePick, or it is not sure. A "none" is never overridden (code, not only the prompt). Always through the same
    // check: the model's reading of the order (action, site, fit, count) against the skill's stored action. If the model is sure of a
    // DIFFERENT valid skill, the user is asked (their own pick first): a past phrasing never silently beats a sure, valid model pick.
    let ownPick = false;
    if (local.kind === "hit" && local.layer === "phrasing" && output.skill_id !== "none" && local.skill.id !== r.skill?.id && local.skill.id !== output.skill_id) {
      const act = await actionOf(tx, local.skill.id);
      const mine = act ? checkRoutePick({ ...output, skill_id: local.skill.id, skill_action: act }, list, o.chatSite, o.prev) : null;
      if (mine?.skill) {
        if (r.skill && checkConfidence(output.confidence) === "high") {
          const f = { fit: mine.fit, extra: mine.extra, ...(mine.repeatCount !== undefined ? { repeatCount: mine.repeatCount } : {}) };
          return { ...mine, skill: null, layer: "phrasing", ask: { candidate: mine.skill, second: r.skill, list }, ...f };
        }
        r = mine; ownPick = true;
      }
    }
    if (!r.skill) return withRows(r);
    const more = { fit: r.fit, extra: r.extra, ...(r.repeatCount !== undefined ? { repeatCount: r.repeatCount } : {}) };
    const picked = r.skill;
    // FIND (layer 4): the user's own phrasings tie two skills, and the model picked one of the two: ask, the model's pick first.
    if (local.kind === "ask" && (local.skill.id === picked.id || local.second.id === picked.id)) {
      const second = local.skill.id === picked.id ? local.second : local.skill;
      return { ...r, skill: null, layer: local.layer, ask: { candidate: picked, second, list }, ...more };
    }
    // A local hit that the model's checked pick confirms is sure (the user's own words, or the description, and the model agree).
    const confirmed = ownPick || (local.kind === "hit" && local.skill.id === picked.id);
    // FIND (layer 4): a pick the model is not sure of is asked about, never run (the code-checked skill is the candidate).
    if (!confirmed && checkConfidence(output.confidence) !== "high") {
      return { ...r, skill: null, layer: "ai", ask: { candidate: picked, list }, ...more };
    }
    return withRows({ ...r, layer: confirmed && local.kind !== "none" ? local.layer : "ai" });
  } catch (e) {
    if (e instanceof AiError) return localAskOnFailure(local, text, list, o.chatSite) ?? { skill: null, site: null, failed: true }; // the ai_usage row stays in the caller's tx
    throw e;
  }
}
