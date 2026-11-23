/**
 * Skill versions (R8, docs/05, docs/11 T4): validated files, content hash, KeyProvider signature,
 * and the fail-closed check before each run. File bytes live in the BlobStore; skill_files keeps path + sha256.
 * Resolver cache updates never call writeSkillVersion (R8).
 */
import { createHash } from "node:crypto";
import { and, eq, ne, sql } from "drizzle-orm";
import { type Fieldmap, type Gates, type Recipe, zActOp, zFieldmap, zGates, zRecipe } from "@orchesh/shared";
import { blobStoreFromEnv, keyProviderFromEnv } from "@orchesh/vault";
import type { Tx } from "./client.ts";
import { skillFiles, skills, subagents } from "./schema.ts";
import { uuidv7 } from "./uuidv7.ts";

const PATHS = ["fieldmap.json", "gates.json", "recipe.json"] as const; // sorted
type SkillPath = (typeof PATHS)[number];
const isPath = (p: string): p is SkillPath => (PATHS as readonly string[]).includes(p);

export interface SkillContent { recipe: Recipe; fieldmap: Fieldmap; gates: Gates }
export type SkillRow = typeof skills.$inferSelect;

/** Thrown on any integrity or state mismatch. Callers must not run the skill (fail closed). */
export class SkillIntegrityError extends Error {
  constructor(skillId: string, reason: string) {
    super(`skill ${skillId}: ${reason}`);
    this.name = "SkillIntegrityError";
  }
}

/** Canonical JSON: keys sorted at every level, no whitespace, undefined keys dropped. */
export const canonicalJson = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map((x) => canonicalJson(x ?? null)).join(",")}]`;
  if (v !== null && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
};

const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

/** sha256 over the path-sorted lines `path:sha256`. */
export const contentHash = (files: { path: string; sha256: string }[]) =>
  sha256([...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((f) => `${f.path}:${f.sha256}`).join("\n"));

const signedText = (s: Pick<SkillRow, "id" | "version" | "contentHash">) => `skill:${s.id}:${s.version}:${s.contentHash}`;
const blobKey = (userId: string, skillId: string, path: string) => `u/${userId}/skills/${skillId}/${path}`;

/** zod per file + cross-file: every TYPE/SELECT bind is in the fieldmap, every gate step is in gates.json. */
const parseFiles = (files: Record<string, unknown>, fail: (reason: string) => never): SkillContent => {
  const extra = Object.keys(files).filter((p) => !isPath(p));
  if (extra.length) fail(`unknown files ${extra.join(", ")}`);
  const parse = <T>(p: SkillPath, schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } }): T => {
    if (!(p in files)) fail(`${p} is missing`);
    const r = schema.safeParse(files[p]);
    if (!r.success) fail(`${p} is invalid: ${r.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
    return (r as { data: T }).data;
  };
  const content: SkillContent = {
    recipe: parse<Recipe>("recipe.json", zRecipe),
    fieldmap: parse<Fieldmap>("fieldmap.json", zFieldmap),
    gates: parse<Gates>("gates.json", zGates),
  };
  for (const s of content.recipe.steps) {
    // v3: a SELECT by a visible option text (`option`, not a session value) needs no fieldmap entry.
    const byOption = s.op === zActOp.enum.SELECT && s.option !== undefined && s.value === undefined;
    if ((s.op === zActOp.enum.TYPE || s.op === zActOp.enum.SELECT) && !byOption && !(s.value && s.value in content.fieldmap))
      fail(`step ${s.id}: bind ${s.value ?? "(none)"} is not in fieldmap.json`);
    if (s.gate != null && !content.gates.some((g) => g.kind === s.gate && g.where.step_id === s.id))
      fail(`step ${s.id}: gate ${s.gate} is not in gates.json`);
  }
  return content;
};

/**
 * Stores a new draft version: validates every file, takes the next version number under a row lock on the
 * sub-agent, writes canonical bytes to the BlobStore, inserts skills + skill_files. Run inside withUser.
 */
export async function writeSkillVersion(
  tx: Tx,
  input: { userId: string; subagentId: string; files: Record<string, unknown> },
): Promise<SkillRow> {
  const fail = (reason: string): never => { throw new SkillIntegrityError("(new)", reason); };
  const content = parseFiles(input.files, fail);
  const [sub] = await tx.select({ userId: subagents.userId }).from(subagents)
    .where(eq(subagents.id, input.subagentId)).for("update");
  if (!sub || sub.userId !== input.userId) fail("sub-agent not found");
  const [{ max }] = await tx.select({ max: sql<number>`coalesce(max(${skills.version}), 0)::int` })
    .from(skills).where(eq(skills.subagentId, input.subagentId));

  const bytes: Record<SkillPath, Buffer> = {
    "recipe.json": Buffer.from(canonicalJson(content.recipe)),
    "fieldmap.json": Buffer.from(canonicalJson(content.fieldmap)),
    "gates.json": Buffer.from(canonicalJson(content.gates)),
  };
  const rows = PATHS.map((path) => ({ path, sha256: sha256(bytes[path]) }));
  const skillId = uuidv7();
  const [skill] = await tx.insert(skills).values({
    id: skillId, userId: input.userId, subagentId: input.subagentId,
    version: max + 1, contentHash: contentHash(rows), status: "draft",
  }).returning();
  await tx.insert(skillFiles).values(rows.map((r) => ({ ...r, userId: input.userId, skillId })));
  // Blobs last: a failed put throws and rolls the rows back.
  // A tx that rolls back after the puts leaves unreferenced blobs under its fresh skill id; the retention job sweeps such orphan blobs (A-58).
  const blobs = blobStoreFromEnv();
  for (const path of PATHS) await blobs.put(blobKey(input.userId, skillId, path), bytes[path], "application/json");
  return skill!;
}

/** Reads the stored bytes and checks them against skill_files and content_hash. Returns the parsed files. */
async function readVerifiedFiles(tx: Tx, skill: SkillRow, fail: (reason: string) => never): Promise<SkillContent> {
  const rows = await tx.select({ path: skillFiles.path, sha256: skillFiles.sha256 }).from(skillFiles)
    .where(eq(skillFiles.skillId, skill.id));
  if (rows.map((r) => r.path).sort().join() !== PATHS.join()) fail("skill_files paths do not match");
  const blobs = blobStoreFromEnv();
  const parsed: Record<string, unknown> = {};
  const actual: { path: string; sha256: string }[] = [];
  for (const r of rows) {
    const b = await blobs.get(blobKey(skill.userId, skill.id, r.path)).catch(() => fail(`${r.path} is missing from storage`));
    const h = sha256(b);
    if (h !== r.sha256) fail(`${r.path} sha256 mismatch`);
    actual.push({ path: r.path, sha256: h });
    try { parsed[r.path] = JSON.parse(b.toString("utf8")); } catch { fail(`${r.path} is not JSON`); }
  }
  if (contentHash(actual) !== skill.contentHash) fail("content hash mismatch");
  return parseFiles(parsed, fail);
}

const lockSkill = async (tx: Tx, skillId: string, fail: (reason: string) => never) => {
  const [skill] = await tx.select().from(skills).where(eq(skills.id, skillId)).for("update");
  return skill ?? fail("not found");
};

/**
 * The user's approve action in the UI (R8) — never called by code on its own. Re-hashes the stored bytes,
 * signs `skill:<id>:<version>:<contentHash>` with KeyProvider.sign (A-11), marks it approved and retires the
 * sub-agent's previously approved version so one version is live.
 */
export async function approveAndSign(tx: Tx, input: { skillId: string; userId: string }): Promise<SkillRow> {
  const fail = (reason: string): never => { throw new SkillIntegrityError(input.skillId, reason); };
  const skill = await lockSkill(tx, input.skillId, fail);
  if (skill.userId !== input.userId) fail("not found");
  if (skill.status !== "draft") fail(`status is ${skill.status}, not draft`);
  await readVerifiedFiles(tx, skill, fail);
  const kmsSignature = await keyProviderFromEnv().sign(signedText(skill));
  await tx.update(skills).set({ status: "retired" })
    .where(and(eq(skills.subagentId, skill.subagentId), eq(skills.status, "approved"), ne(skills.id, skill.id)));
  const [approved] = await tx.update(skills)
    .set({ kmsSignature, status: "approved", approvedBy: input.userId, approvedAt: new Date() })
    .where(eq(skills.id, skill.id)).returning();
  return approved!;
}

/**
 * Before each run (B4.3, docs/11 T4): status approved, signature valid over the stored hash, every file's bytes
 * match skill_files.sha256 and content_hash, every file schema-valid. Throws SkillIntegrityError on any mismatch.
 */
export async function loadVerifiedSkill(tx: Tx, skillId: string): Promise<SkillContent & { skill: SkillRow }> {
  const fail = (reason: string): never => { throw new SkillIntegrityError(skillId, reason); };
  const [skill] = await tx.select().from(skills).where(eq(skills.id, skillId));
  if (!skill) fail("not found");
  if (skill!.status !== "approved" || !skill!.approvedBy || !skill!.approvedAt) fail(`status is ${skill!.status}, not approved`);
  if (!skill!.kmsSignature) fail("not signed");
  const sigOk = await keyProviderFromEnv().verify(signedText(skill!), skill!.kmsSignature!).catch(() => false);
  if (!sigOk) fail("signature does not verify");
  return { skill: skill!, ...(await readVerifiedFiles(tx, skill!, fail)) };
}
