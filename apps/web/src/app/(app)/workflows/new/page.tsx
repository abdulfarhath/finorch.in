import type { Metadata } from "next";
import { WORKFLOW_UI_TERMS as T } from "@orchesh/shared";
import { loadSavedSubagents } from "@/lib/saved-subagents";
import { withRequestUser } from "@/lib/session";
import { emptyDraft } from "@/lib/workflows/editor-model";
import { WorkflowEditor } from "../WorkflowEditor";

export const metadata: Metadata = { title: T.newTitle };

/** A new workflow: an empty list of steps and the user's saved skills to choose from. */
export default async function NewWorkflowPage() {
  const skills = await withRequestUser(async (tx) => (await loadSavedSubagents(tx)).map((s) => ({ id: s.subagentId, name: s.name, agentName: s.agentName })));
  return <WorkflowEditor initial={emptyDraft()} skills={skills} />;
}
