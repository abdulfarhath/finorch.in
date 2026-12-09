import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { WORKFLOW_UI_TERMS as T } from "@orchesh/shared";
import { fmtDay } from "@/lib/list-format";
import { loadSavedSubagents } from "@/lib/saved-subagents";
import { withRequestUser } from "@/lib/session";
import { draftOf } from "@/lib/workflows/editor-model";
import { workflowStore } from "@/lib/workflows/store";
import { WorkflowEditor } from "../WorkflowEditor";

export const metadata: Metadata = { title: T.pageTitle };

/** One workflow in the editor. Another user's workflow is not found (RLS), the same as one that does not exist. */
export default async function WorkflowPage({ params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const data = await withRequestUser(async (tx) => ({
    w: await workflowStore.get(tx, id.data),
    skills: (await loadSavedSubagents(tx)).map((s) => ({ id: s.subagentId, name: s.name, agentName: s.agentName })),
  }));
  if (!data.w) notFound();
  const { w, skills } = data;
  return (
    <WorkflowEditor
      id={w.id} initial={draftOf(w.name, w.schedule, w.definition)} skills={skills} version={w.version}
      saves={w.versions.map((v) => ({ version: v.version, when: fmtDay(v.createdAt) }))}
    />
  );
}
