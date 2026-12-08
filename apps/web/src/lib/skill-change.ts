/**
 * Skill change helpers (B6.3, docs/04 §5, docs/09 U4): edited files → zod + cross-file checks → diff against the
 * live version, for the change-summary call on the value-free diff (replay repair uses them).
 * The page flow (proposeChange / approveChange) had no caller and was removed (D-cleanup1); it is in git history.
 *
 * The resolver cache (T1) is never read or written here: cache entries are not skill versions (R8).
 */
import { type SkillContent, canonicalJson } from "@orchesh/db";
import { NO_RULES, zActOp, zFieldmap, zGates, zRecipe } from "@orchesh/shared";
import { knownBind } from "./teach-check";

const FILE_KEYS = ["recipe", "fieldmap", "gates"] as const;
type FileKey = (typeof FILE_KEYS)[number];
type RawFiles = Record<FileKey, string>;
type FileErrors = Partial<Record<FileKey, string>>;

const SCHEMA = { recipe: zRecipe, fieldmap: zFieldmap, gates: zGates } as const;

// shortcut: same regex as SUBMIT_WORDS in lib/teach-check.ts (not exported there) — upgrade: export it from teach-check.ts and import it here
const SUBMIT_WORDS = /\b(submit|final submit|pay|payment|make payment|proceed to pay|e-?sign|file return)\b/i;

/** Pretty JSON for the editor textareas. */
export const pretty = (c: SkillContent): RawFiles => ({
  recipe: JSON.stringify(c.recipe, null, 2), fieldmap: JSON.stringify(c.fieldmap, null, 2), gates: JSON.stringify(c.gates, null, 2),
});

/**
 * JSON.parse + zod per file, then the cross-file rules writeSkillVersion enforces (A-37) plus: unique step ids,
 * values are session value names (`session.x`), submit/payment steps are gates (R1), gates.json lists only gate steps.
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
        if (!s.value) errors.recipe.push(`Step ${s.id}: ${s.op} needs a bind`);
        else {
          if (!knownBind(s.value)) errors.recipe.push(`Step ${s.id}: bind ${s.value} is not a session value name (session.<name>)`);
          if (!(s.value in fieldmap)) errors.fieldmap.push(`Step ${s.id}: bind ${s.value} is not in fieldmap.json`);
        }
      } else if (s.value !== undefined) errors.recipe.push(`Step ${s.id}: ${s.op} cannot have a bind`);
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

const newDomains = (before: SkillContent, after: SkillContent) =>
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
      s.value && `bind ${s.value}`, s.file && `file ${s.file}`].filter(Boolean).join(" · ");
  const old = new Map(before.recipe.steps.map((s) => [s.id, s]));
  for (const s of after.recipe.steps) {
    const b = old.get(s.id);
    if (!b) lines.push(`added step "${s.intent}": ${step(s)}`);
    else if (canonicalJson(b) !== canonicalJson(s)) {
      const keys = (["intent", "page", "op", "target", "value", "file", "gate", "expect", "idempotent", "by", "option"] as const)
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
  // Lane rules: the owner's failure and check rules (owner words and named outcomes, never values).
  const rb = before.rules ?? NO_RULES;
  const ra = after.rules ?? NO_RULES;
  const match = (m: { text: string; role?: string | undefined; state?: string | undefined }) =>
    `"${m.text}"${m.role ? ` as ${m.role}` : ""}${m.state ? ` ${m.state}` : ""}`;
  const rulesOf = (r: typeof NO_RULES) => new Map([
    ...r.failure.map((f) => [`stop rule ${match(f.when)} -> ${f.outcome}`, "stop"] as const),
    ...r.check.map((c) => [`end check ${match(c.expect)}`, "check"] as const),
  ]);
  const [mb, ma] = [rulesOf(rb), rulesOf(ra)];
  for (const k of ma.keys()) if (!mb.has(k)) lines.push(`new ${k}`);
  for (const k of mb.keys()) if (!ma.has(k)) lines.push(`removed ${k}`);
  if (before.recipe.name !== after.recipe.name) lines.push(`renamed skill "${before.recipe.name}" -> "${after.recipe.name}"`);
  return lines.join("\n") || "no structural change";
}
