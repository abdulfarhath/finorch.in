/**
 * Skill change flow (B6.3, docs/04 §5, docs/09 U4): edited files → zod + cross-file checks → diff against the
 * live version → change-summary call on the value-free diff → the user's "Approve and sign" → new version.
 *
 * The resolver cache (T1) is never read or written here, and a cache update never comes through here:
 * cache entries are not skill versions (R8). Only a user approval in the UI creates a version.
 */
import { createHash } from "node:crypto";
import { AiError, call } from "@orchesh/ai-proxy";
import {
  type SkillContent, type Tx, SkillIntegrityError, approveAndSign, canonicalJson, contentHash, eq, loadVerifiedSkill,
  subagents, withUser, writeSkillVersion,
} from "@orchesh/db";
import { type ChangeSummary, zActOp, zAiPurpose, zChangeSummary, zFieldmap, zGates, zRecipe } from "@orchesh/shared";
import { auditAs } from "./audit";
import { appDb } from "./db";
import { liveSkillRow } from "./skill-pages";
import { KNOWN_BINDS } from "./teach-check";

export const FILE_KEYS = ["recipe", "fieldmap", "gates"] as const;
export type FileKey = (typeof FILE_KEYS)[number];
export type RawFiles = Record<FileKey, string>;
export type FileErrors = Partial<Record<FileKey, string>>;

const SCHEMA = { recipe: zRecipe, fieldmap: zFieldmap, gates: zGates } as const;
const PATH: Record<FileKey, string> = { recipe: "recipe.json", fieldmap: "fieldmap.json", gates: "gates.json" };

// shortcut: same regex as SUBMIT_WORDS in lib/teach-check.ts (not exported there) — upgrade: export it from teach-check.ts and import it here
const SUBMIT_WORDS = /\b(submit|final submit|pay|payment|make payment|proceed to pay|e-?sign|file return)\b/i;

export class ChangeError extends Error {}

/** Pretty JSON for the editor textareas. */
export const pretty = (c: SkillContent): RawFiles => ({
  recipe: JSON.stringify(c.recipe, null, 2), fieldmap: JSON.stringify(c.fieldmap, null, 2), gates: JSON.stringify(c.gates, null, 2),
});

/**
 * JSON.parse + zod per file, then the cross-file rules writeSkillVersion enforces (A-37) plus: unique step ids,
 * binds are client profile fields, submit/payment steps are gates (R1), gates.json lists only gate steps.
 * Errors are keyed by the file to fix, so the editor shows them next to that textarea.
 */
export function parseCandidate(raw: RawFiles): { content: SkillContent } | { errors: FileErrors } {
  const errors: Record<FileKey, string[]> = { recipe: [], fieldmap: [], gates: [] };
  const out: Partial<SkillContent> = {};
  for (const k of FILE_KEYS) {
    let json: unknown;
    try { json = JSON.parse(raw[k]); } catch (e) {
      errors[k].push(`Not valid JSON: ${(e as Error).message}`);
      continue;
    }
    const r = SCHEMA[k].safeParse(json);
    if (r.success) (out as Record<FileKey, unknown>)[k] = r.data;
    else errors[k].push(...r.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "(file)"}: ${i.message}`));
  }
  if (out.recipe && out.fieldmap && out.gates) {
    const { recipe, fieldmap, gates } = out as SkillContent;
    const ids = new Set<string>();
    for (const s of recipe.steps) {
      if (ids.has(s.id)) errors.recipe.push(`Step ${s.id}: step id is used twice`);
      ids.add(s.id);
      if (s.gate != null) {
        if (!gates.some((g) => g.kind === s.gate && g.where.step_id === s.id)) errors.gates.push(`Step ${s.id}: gate ${s.gate} is not in gates.json`);
        continue;
      }
      if (SUBMIT_WORDS.test([s.intent, ...(s.target?.label ?? [])].join(" ")))
        errors.recipe.push(`Step ${s.id}: looks like a submit or payment action; it must be a gate step (you do it)`);
      if (s.op === zActOp.enum.TYPE || s.op === zActOp.enum.SELECT) {
        if (!s.bind) errors.recipe.push(`Step ${s.id}: ${s.op} needs a bind`);
        else {
          if (!KNOWN_BINDS.has(s.bind)) errors.recipe.push(`Step ${s.id}: bind ${s.bind} is not a client profile field`);
          if (!(s.bind in fieldmap)) errors.fieldmap.push(`Step ${s.id}: bind ${s.bind} is not in fieldmap.json`);
        }
      } else if (s.bind !== undefined) errors.recipe.push(`Step ${s.id}: ${s.op} cannot have a bind`);
    }
    for (const g of gates) {
      if (!recipe.steps.some((s) => s.id === g.where.step_id && s.gate === g.kind))
        errors.gates.push(`Gate ${g.kind} at step ${g.where.step_id}: no such gate step in recipe.json`);
    }
  }
  const found = FILE_KEYS.filter((k) => errors[k].length);
  if (found.length) return { errors: Object.fromEntries(found.map((k) => [k, errors[k].join("; ")])) };
  return { content: out as SkillContent };
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Same hash writeSkillVersion stores: sha256 over sorted `path:sha256(canonical bytes)` lines (A-37). */
export const candidateHash = (c: SkillContent) =>
  contentHash(FILE_KEYS.map((k) => ({ path: PATH[k], sha256: sha256(canonicalJson(c[k])) })));

/** Canonical file text: what the approve form posts back, so the user signs exactly what the diff showed. */
const canonicalFiles = (c: SkillContent): RawFiles =>
  ({ recipe: canonicalJson(c.recipe), fieldmap: canonicalJson(c.fieldmap), gates: canonicalJson(c.gates) });

export const newDomains = (before: SkillContent, after: SkillContent) =>
  after.recipe.domains.filter((d) => !before.recipe.domains.includes(d));

/**
 * Plain-text structure diff for the change-summary prompt `{{diff}}` (docs/07): step ids, pages, roles,
 * labels, bind names, gate kinds, domains. Skill files never hold values (R2, R3), so neither does this.
 */
// shortcut: a second, text-only copy of SkillDiff's row logic (SkillDiff renders JSX and exports no rows) — upgrade: export a `skillDiffRows(before, after)` from components/SkillDiff.tsx and use it for both
export function diffText(before: SkillContent, after: SkillContent): string {
  const lines: string[] = [];
  const st = (v: unknown) => (v === undefined || v === null ? "(none)" : typeof v === "string" ? v : canonicalJson(v));
  const step = (s: SkillContent["recipe"]["steps"][number]) =>
    [`page ${s.page}`, s.gate != null ? `gate ${s.gate}` : s.op, s.target && `${s.target.role} "${s.target.label.join(" / ")}"`,
      s.bind && `bind ${s.bind}`, s.file && `file ${s.file}`].filter(Boolean).join(" · ");
  const old = new Map(before.recipe.steps.map((s) => [s.id, s]));
  for (const s of after.recipe.steps) {
    const b = old.get(s.id);
    if (!b) lines.push(`added step "${s.intent}": ${step(s)}`);
    else if (canonicalJson(b) !== canonicalJson(s)) {
      const keys = (["intent", "page", "op", "target", "bind", "file", "gate", "expect", "idempotent"] as const)
        .filter((k) => canonicalJson(b[k] ?? null) !== canonicalJson(s[k] ?? null));
      lines.push(`changed step "${s.intent}" (${step(s)}): ${keys.map((k) => `${k} ${st(b[k])} -> ${st(s[k])}`).join("; ")}`);
    }
  }
  const now = new Set(after.recipe.steps.map((s) => s.id));
  for (const b of before.recipe.steps) if (!now.has(b.id)) lines.push(`removed step "${b.intent}": ${step(b)}`);
  const field = (f: SkillContent["fieldmap"][string]) => `"${f.label}" ${f.role} ${f.required ? "required" : "optional"}${f.validator ? ` check ${f.validator}` : ""}`;
  for (const [k, f] of Object.entries(after.fieldmap)) {
    const b = before.fieldmap[k];
    if (!b) lines.push(`new field ${k}: ${field(f)}`);
    else if (canonicalJson(b) !== canonicalJson(f)) lines.push(`changed field ${k}: ${field(b)} -> ${field(f)}`);
  }
  for (const [k, b] of Object.entries(before.fieldmap)) if (!(k in after.fieldmap)) lines.push(`removed field ${k}: ${field(b)}`);
  const gk = (g: SkillContent["gates"][number]) => `${g.kind} at page ${g.where.page}`;
  const gs = (gs: SkillContent["gates"]) => new Set(gs.map(gk));
  const [gb, ga] = [gs(before.gates), gs(after.gates)];
  for (const g of ga) if (!gb.has(g)) lines.push(`new gate ${g}`);
  for (const g of gb) if (!ga.has(g)) lines.push(`removed gate ${g}`);
  for (const d of newDomains(before, after)) lines.push(`new domain ${d}`);
  for (const d of before.recipe.domains) if (!after.recipe.domains.includes(d)) lines.push(`removed domain ${d}`);
  if (canonicalJson(before.recipe.branches ?? []) !== canonicalJson(after.recipe.branches ?? [])) lines.push("changed branches");
  if (before.recipe.name !== after.recipe.name) lines.push(`renamed skill "${before.recipe.name}" -> "${after.recipe.name}"`);
  return lines.join("\n") || "no structural change";
}

const AI_MESSAGE: Record<AiError["code"], string> = {
  no_key: "No AI summary: add your Anthropic API key in Settings.",
  cap_month: "No AI summary: your monthly AI token limit is reached.",
  cap_run: "No AI summary: the token cap was reached.",
  cap_turns: "No AI summary: the AI turn cap was reached.",
  pii_blocked: "No AI summary: the diff looked like it held personal data, so it was not sent.",
  invalid_output: "No AI summary: the AI returned an invalid summary twice.",
  api: "No AI summary: the AI request failed.",
  api_rejected: "No AI summary: the AI service rejected the request.",
};

export interface Preview {
  subagentId: string;
  baseSkillId: string;
  baseVersion: number;
  before: SkillContent;
  after: SkillContent;
  hash: string;
  files: RawFiles;
  noChange: boolean;
  newDomains: string[];
  summary: ChangeSummary | null;
  summaryError?: string;
}

/** The live version with its verified files, or a ChangeError the page shows. */
async function liveBase(tx: Tx, subagentId: string) {
  const row = await liveSkillRow(tx, subagentId);
  if (!row) throw new ChangeError("This sub-agent has no live version. Teach it first.");
  const v = await loadVerifiedSkill(tx, row.id).catch(() => null);
  if (!v) throw new ChangeError("The live version failed its integrity check. It cannot be changed until it is fixed.");
  return { skill: v.skill, files: { recipe: v.recipe, fieldmap: v.fieldmap, gates: v.gates } satisfies SkillContent };
}

/**
 * Diff + AI summary for the edited files. No version is written. Same content hash as live → "No change",
 * no AI call. AiError is caught inside the tx so its ai_usage rows commit (R14); the diff still shows.
 */
export async function proposeChange(userId: string, subagentId: string, after: SkillContent): Promise<Preview> {
  return withUser(appDb(), userId, async (tx) => {
    const live = await liveBase(tx, subagentId);
    const hash = candidateHash(after);
    const base = {
      subagentId, baseSkillId: live.skill.id, baseVersion: live.skill.version, before: live.files, after, hash,
      files: canonicalFiles(after), newDomains: newDomains(live.files, after),
    };
    if (hash === live.skill.contentHash) return { ...base, noChange: true, summary: null };
    try {
      const { output } = await call(
        { purpose: zAiPurpose.enum.change_summary, prompt: "change-summary", vars: { diff: diffText(live.files, after) }, schema: zChangeSummary },
        { tx, userId },
      );
      return { ...base, noChange: false, summary: output };
    } catch (e) {
      if (!(e instanceof AiError)) throw e;
      return { ...base, noChange: false, summary: null, summaryError: AI_MESSAGE[e.code] };
    }
  });
}

/**
 * The user's "Approve and sign" (R8). Locks the sub-agent, checks the live version is still the diff's base and the
 * files hash to what the diff showed, then writeSkillVersion + approveAndSign (the old live version is retired, A-37).
 * The new version starts at autonomy `suggest` (column default), as a taught version does.
 */
export async function approveChange(
  userId: string,
  input: { subagentId: string; baseSkillId: string; hash: string; files: RawFiles },
): Promise<{ version: number }> {
  const parsed = parseCandidate(input.files);
  if ("errors" in parsed) throw new ChangeError("The files failed their checks. Preview the change again.");
  if (candidateHash(parsed.content) !== input.hash) throw new ChangeError("The files differ from the diff you saw. Preview the change again.");
  try {
    return await withUser(appDb(), userId, async (tx) => {
      const [sub] = await tx.select({ id: subagents.id }).from(subagents).where(eq(subagents.id, input.subagentId)).for("update");
      if (!sub) throw new ChangeError("Sub-agent not found.");
      const live = await liveSkillRow(tx, sub.id);
      if (!live || live.id !== input.baseSkillId) throw new ChangeError("The live version changed. Preview the change again.");
      if (live.contentHash === input.hash) throw new ChangeError("No change: the files match the live version.");
      const draft = await writeSkillVersion(tx, {
        userId, subagentId: sub.id,
        files: { "recipe.json": parsed.content.recipe, "fieldmap.json": parsed.content.fieldmap, "gates.json": parsed.content.gates },
      });
      const skill = await approveAndSign(tx, { skillId: draft.id, userId });
      await auditAs(tx, { userId, actor: "user" }, "skill.change.approve", skill.id,
        `v${live.version} to v${skill.version} · ${skill.contentHash.slice(0, 12)}`);
      return { version: skill.version };
    });
  } catch (e) {
    if (e instanceof SkillIntegrityError) throw new ChangeError(`The skill files failed their checks: ${e.message}`);
    throw e;
  }
}
