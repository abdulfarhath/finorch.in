/**
 * D-rev21 (SPEC-5 A7, RN-1): "which saved skill does this order?" is the model's choice, not a word list. ONE small-model
 * call (`prompts/system/route-skill.md`, purpose `route`, code-built forced tool `route_skill`, one ai_usage row).
 * Input: the order (the user's own words, PII-scanned when it entered the chat), the user's saved skills (id, name,
 * agent, sites, param NAMES: never a value) and the allowed hosts. Output: a skill id or none, the order's site, and the
 * action of the order and of the skill. Code checks it all (route-skill-check.ts) and decides.
 */
import { AiError, call, scanPii, type CodeTool } from "@orchesh/ai-proxy";
import { SHEET_MIMES } from "./list/sheet-mimes";
import { agents, and, desc, eq, inArray, isNotNull, loadVerifiedSkill, rules, sessionFiles, skills, subagents, type Tx } from "@orchesh/db";
import { zAiPurpose } from "@orchesh/shared";
import { z } from "zod";
import { checkRoutePick, ROUTE_ACTIONS, ROUTE_EXTRAS, ROUTE_FITS, type RouteAction, type RouteExtra, type RouteFit, type RouteSkillEntry } from "./route-skill-check";
import { REPEAT_MAX } from "./engine/extend-types";
import { cleanHost } from "./site-check";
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
      // #6 loop over a list: a structured field, chosen by the model (no word list): the order asks to do the task once per row of a sheet.
      each_row: { type: "string", enum: [...sheets, "upload", "none"], description: "The order asks to do the task once for each row of a sheet: the key of that sheet in <sheets>; \"upload\" when the sheet it names is not in <sheets>; \"none\" otherwise." },
    },
  },
});
const zOut = z.object({
  skill_id: z.string().max(80), site: z.string().max(253), order_action: z.enum(ROUTE_ACTIONS), skill_action: z.enum(ROUTE_ACTIONS),
  // EXT: loose on purpose: code checks the shape (checkFit); a bad answer counts as "same", it never fails the call.
  fit: z.unknown().optional(), extra: z.unknown().optional(), repeat_count: z.unknown().optional(), each_row: z.unknown().optional(),
});

/** The user's saved (approved, signed, verified) skills: id, name, agent, sites, param names. RLS: the caller's own. */
export async function savedSkillList(tx: Tx): Promise<RouteSkillEntry[]> {
  const rows = await tx.select({ id: subagents.id, name: subagents.name, agentId: subagents.agentId, agent: agents.name, skillId: skills.id })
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
      out.push({ id: r.id, agentId: r.agentId, name: r.name, agent: r.agent, sites, params, ...(recipe.repeat ? { repeats: true } : {}), skillId: r.skillId, doc: skillDoc({ name: r.name, sites, steps: recipe.steps }) });
    } catch { /* a skill that does not verify is not offered */ }
  }
  return out;
}

/** `failed`: the model call failed (D-rev27: a site-less order is then asked about, never continued on a guess). */
export type RouteSkillResult = {
  skill: RouteSkillEntry | null; site: string | null; action?: RouteAction; askApp?: boolean; failed?: true;
  /** EXT: how the order fits the picked skill (checked by code). `extends` offers the extend card. */
  fit?: RouteFit; extra?: RouteExtra[]; repeatCount?: number;
  /** #6: the order asks to run the picked skill once per row of this stored sheet (a session file id of this user), or of a sheet not attached yet. */
  eachRow?: { fileId: string } | "upload";
};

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
  const list = await savedSkillList(tx);
  if (!text || (!list.length && !o.needSite)) return { skill: null, site: null };
  const allowed = await tx.selectDistinct({ domain: rules.domain }).from(rules).where(and(eq(rules.verdict, "allow"), isNotNull(rules.approvedAt)));
  const q = (s: string) => JSON.stringify(s.slice(0, 80));
  const near = new Map((await likelyFor(tx, ctx.userId, text, textsOf(list))).map((n) => [n.id, n.score])); // L1: by meaning
  const sheets = list.length ? await sheetKeys(tx) : [];
  const skillsVar = list.map((s) => `- id=${s.id} name=${q(s.name)} agent=${q(s.agent)} sites: ${s.sites.join(", ") || "-"}; params: ${s.params.join(", ") || "-"}${near.has(s.id) ? "; likely-same-meaning: yes" : ""}`).join("\n") || "(none)";
  try {
    const { output } = await call(
      { purpose: zAiPurpose.enum.route, prompt: "route-skill", schema: zOut, tool: tool(list.map((s) => s.id), sheets.map((x) => x.key)), vars: {
        order: text, skills: skillsVar, sites: allowed.map((r) => r.domain).slice(0, 40).join(", ") || "(none)",
        sheets: sheets.map((x) => `- ${x.key} = ${JSON.stringify(x.name)}`).join("\n") || "(none)",
      } },
      { tx, userId: ctx.userId, ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}) },
    );
    const picked = checkRoutePick(output, list, o.chatSite, o.prev); // D-rev27: the chat's stored action, never sent to the model
    const eachRow = picked.skill ? eachRowOf(output.each_row, sheets) : undefined; // #6: only with a picked skill
    return eachRow ? { ...picked, eachRow } : picked;
  } catch (e) {
    if (e instanceof AiError) return { skill: null, site: null, failed: true }; // the ai_usage row stays in the caller's tx
    throw e;
  }
}
