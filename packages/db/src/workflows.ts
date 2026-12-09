/**
 * Workflow versions (#5, R8, D-wf1): the definition (value NAMES only) is stored as jsonb, its canonical JSON is
 * hashed, and the owner's save signs `workflow:<id>:<version>:<hash>` with the same KeyProvider as skills. A run loads
 * the version through `loadVerifiedWorkflow`, which re-hashes the stored definition and checks the signature: a row
 * changed in the database after signing is refused (fail closed), like loadVerifiedSkill.
 */
import { createHash } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { type WorkflowDefinition, zWorkflowDefinition } from "@orchesh/shared";
import { keyProviderFromEnv } from "@orchesh/vault";
import type { Tx } from "./client.ts";
import { workflowVersions, workflows } from "./schema.ts";
import { canonicalJson } from "./skills.ts";
import { uuidv7 } from "./uuidv7.ts";

export type WorkflowVersionRow = typeof workflowVersions.$inferSelect;

export class WorkflowIntegrityError extends Error {
  constructor(versionId: string, reason: string) {
    super(`workflow version ${versionId}: ${reason}`);
    this.name = "WorkflowIntegrityError";
  }
}

/** sha256 of the canonical JSON of a definition. A save hashes the parsed definition; a run hashes the stored jsonb AS WRITTEN (so a field the parser would drop or default still changes the hash). */
export const workflowHash = (d: unknown) => createHash("sha256").update(canonicalJson(d)).digest("hex");
const signedText = (v: Pick<WorkflowVersionRow, "id" | "workflowId" | "version" | "contentHash">) =>
  `workflow:${v.workflowId}:${v.id}:${v.version}:${v.contentHash}`;

/**
 * The owner's save (R8): a new version (next number, under a row lock on the workflow), hashed, signed and approved at
 * once (the Save press is the owner's approval, as [Save] is for a skill); the previous approved version is retired.
 */
export async function saveWorkflowVersion(
  tx: Tx, input: { workflowId: string; userId: string; definition: unknown },
): Promise<WorkflowVersionRow> {
  const definition = zWorkflowDefinition.parse(input.definition);
  const [wf] = await tx.select({ id: workflows.id, userId: workflows.userId }).from(workflows).where(eq(workflows.id, input.workflowId)).for("update");
  if (!wf || wf.userId !== input.userId) throw new WorkflowIntegrityError(input.workflowId, "workflow not found");
  const [last] = await tx.select({ version: workflowVersions.version }).from(workflowVersions)
    .where(eq(workflowVersions.workflowId, wf.id)).orderBy(desc(workflowVersions.version)).limit(1);
  const row = { id: uuidv7(), workflowId: wf.id, version: (last?.version ?? 0) + 1, contentHash: workflowHash(definition) };
  const kmsSignature = await keyProviderFromEnv().sign(signedText(row));
  await tx.update(workflowVersions).set({ status: "retired" })
    .where(and(eq(workflowVersions.workflowId, wf.id), eq(workflowVersions.status, "approved")));
  const [saved] = await tx.insert(workflowVersions).values({
    ...row, userId: input.userId, definition, kmsSignature, status: "approved", approvedBy: input.userId, approvedAt: new Date(),
  }).returning();
  await tx.update(workflows).set({ updatedAt: sql`now()` }).where(eq(workflows.id, wf.id));
  return saved!;
}

/** The live (approved) version of a workflow, or null. Not verified: run through loadVerifiedWorkflow. */
export async function liveWorkflowVersion(tx: Tx, workflowId: string): Promise<WorkflowVersionRow | null> {
  const [v] = await tx.select().from(workflowVersions)
    .where(and(eq(workflowVersions.workflowId, workflowId), eq(workflowVersions.status, "approved")))
    .orderBy(desc(workflowVersions.version)).limit(1);
  return v ?? null;
}

/**
 * Before a run (and before each block, R8): approved, signed, the signature verifies over the stored hash, the stored
 * definition re-hashes to that hash and parses. Throws WorkflowIntegrityError otherwise (fail closed).
 */
export async function loadVerifiedWorkflow(tx: Tx, versionId: string): Promise<{ version: WorkflowVersionRow; definition: WorkflowDefinition }> {
  const fail = (reason: string): never => { throw new WorkflowIntegrityError(versionId, reason); };
  const [v] = await tx.select().from(workflowVersions).where(eq(workflowVersions.id, versionId));
  if (!v) return fail("not found");
  if (v.status === "draft" || !v.approvedAt || !v.approvedBy) fail(`status is ${v.status}, not approved`);
  if (!v.kmsSignature) fail("not signed");
  const sigOk = await keyProviderFromEnv().verify(signedText(v), v.kmsSignature!).catch(() => false);
  if (!sigOk) fail("signature does not verify");
  if (workflowHash(v.definition) !== v.contentHash) fail("definition does not match its hash"); // the stored JSON as written, not the parsed copy
  const parsed = zWorkflowDefinition.safeParse(v.definition);
  if (!parsed.success) fail("definition is invalid");
  return { version: v, definition: parsed.data! };
}
