import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { RunError } from "@orchesh/db";
import { TERMS } from "@orchesh/shared";
import { extensionId } from "@/lib/extension-id";
import { loadRunView } from "@/lib/run-view";
import { withRequestUser } from "@/lib/session";
import { RunLive } from "./RunLive";
import "@/components/templates/templates.css";
import "./run.css";

export const metadata: Metadata = { title: TERMS.run };

/**
 * Run page (FX5.8, FX6.2, D-run1): one route, one card in the chat style; the card follows the run's mode and status:
 * working, paused, your turn, field review before submit, result. Data: loadRunView (lib/run-view.ts); words:
 * run-card.ts; live updates: RunLive polls. templates.css gives the small chat buttons and the details toggle.
 */
export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const view = await withRequestUser((tx) => loadRunView(tx, id.data)).catch((e: unknown) => {
    if (e instanceof RunError) return null;
    throw e;
  });
  if (!view) notFound();
  return <RunLive initial={view} extensionId={extensionId()} />;
}
