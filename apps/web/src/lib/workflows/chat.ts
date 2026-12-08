/**
 * #5 WORKFLOWS (D-wf1): "run my monthly GST workflow" in the chat. An order is matched to the owner's workflows BY MEANING
 * (owner rule: no word lists, no synonym tables): the same code vector as L1 (skills/similar-core.ts: word and trigram
 * overlap, hashed, cosine) over the workflow's NAME and its block LABELS. A workflow starts only when it fits the order
 * well (WORKFLOW_MIN), clearly better than the next workflow (MARGIN), and better than every saved skill does (SKILL_MARGIN),
 * so "download GSTR-2B" still replays the skill and does not start a workflow that happens to contain it. Pure matching here
 * (no DB), the DB step in `tryWorkflowOrder`. Labels and names only go in (R2/R3).
 */
import { desc, eq, workflows, workflowVersions, type Tx } from "@orchesh/db";
import { WORKFLOW_TERMS as T } from "@orchesh/shared";
import { cosine, embed } from "../skills/similar-core";
import { WorkflowError } from "./engine";
import { workflowStore } from "./store";

// shortcut: the chat match thresholds (0.45, margins 0.1 / 0.05) are fixed and not tuned on real orders — upgrade: tune them on a held-out set of real orders, like the L1 skill match
export const WORKFLOW_MIN = 0.45;
export const MARGIN = 0.1;
export const SKILL_MARGIN = 0.05;

export interface WorkflowText { id: string; name: string; labels: readonly string[] }

const docOf = (w: WorkflowText) => [w.name, w.name, ...w.labels].join(" . ");

/** The one workflow that fits the order by meaning, or null. `skillDocs`: the texts of the saved skills (name + labels). */
export function matchWorkflow(order: string, list: readonly WorkflowText[], skillDocs: readonly string[] = []): WorkflowText | null {
  const o = embed(order);
  const scored = list.map((w) => ({ w, score: cosine(o, embed(docOf(w))) })).sort((a, b) => b.score - a.score);
  const [top, next] = scored;
  if (!top || top.score < WORKFLOW_MIN) return null;
  if (next && top.score - next.score < MARGIN) return null;
  const bestSkill = Math.max(0, ...skillDocs.map((d) => cosine(o, embed(d))));
  return top.score - bestSkill >= SKILL_MARGIN ? top.w : null;
}

/**
 * Called first by the chat's order routing. When an order is a workflow's: starts it (trigger "chat"), puts a text card in
 * the chat and returns true (the order is handled). Otherwise false and nothing was done.
 */
export async function tryWorkflowOrder(
  tx: Tx, user: { id: string }, chatId: string, order: string, post: (tx: Tx, text: string) => Promise<void>,
): Promise<boolean> {
  const rows = await tx.select({ id: workflows.id, name: workflows.name }).from(workflows).where(eq(workflows.archived, false)).orderBy(desc(workflows.updatedAt)).limit(50);
  if (!rows.length) return false;
  const list: WorkflowText[] = [];
  for (const r of rows) {
    const [v] = await tx.select({ d: workflowVersions.definition }).from(workflowVersions).where(eq(workflowVersions.workflowId, r.id)).orderBy(desc(workflowVersions.version)).limit(1);
    list.push({ id: r.id, name: r.name, labels: (v?.d.blocks ?? []).map((b) => b.label) });
  }
  // The cheap test first: skill texts are read (and their signatures checked) only when a workflow already fits.
  if (!matchWorkflow(order, list)) return false;
  const { savedSkillList } = await import("../route-skill");
  const skillDocs = (await savedSkillList(tx)).map((s) => s.doc ?? s.name);
  const hit = matchWorkflow(order, list, skillDocs);  if (!hit) return false;
  try {
    // A savepoint: a start that fails half way leaves nothing behind, and the chat's own transaction stays usable.
    await tx.transaction((sp) => workflowStore.start(sp, user.id, hit.id, { trigger: "chat", chatId }));
  } catch (e) {
    // L1: only our own plain sentences reach the chat; any other error (a driver message, a value) is not shown.
    await post(tx, T.notStarted(hit.name, e instanceof WorkflowError ? e.message.slice(0, 160) : ""));
    return true;
  }
  await post(tx, T.started(hit.name));
  return true;
}
