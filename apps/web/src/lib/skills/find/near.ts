/**
 * FIND: the finder's best saved skill for an order, from the local layers only (no model call), for the end card of a learning run
 * (engine/finish.ts): it is tried first by similarSkill, which still checks site and action. Never throws.
 */
import type { Tx } from "@orchesh/db";
import { savedSkillList } from "../../route-skill";
import { findLocal } from "./find";

export async function finderCandidate(tx: Tx, order: string, exceptSubagentId: string): Promise<string | null> {
  try {
    const list = (await savedSkillList(tx)).filter((s) => s.id !== exceptSubagentId);
    const f = await findLocal(tx, order, list);
    return f.kind === "hit" || f.kind === "ask" ? f.skill.id : f.near?.id ?? null;
  } catch {
    return null;
  }
}
