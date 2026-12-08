import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { WORKFLOW_UI_TERMS as T } from "@orchesh/shared";
import { withRequestUser } from "@/lib/session";
import { runToJson } from "@/lib/workflows/run-json";
import { workflowStore } from "@/lib/workflows/store";
import { WorkflowRunLive } from "./WorkflowRunLive";

export const metadata: Metadata = { title: T.pageTitle };

/** A workflow run: one row per step with its state and a plain note. Polls while the run is live. */
export default async function WorkflowRunPage({ params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const view = await withRequestUser((tx) => workflowStore.run(tx, id.data));
  if (!view) notFound();
  return <WorkflowRunLive initial={runToJson(view)} />;
}
