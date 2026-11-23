import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { agents, eq } from "@orchesh/db";
import { withRequestUser } from "@/lib/session";

/** Old officer link (chat `open_officer`): the officer view is the Officers page filtered by slug (FX8.2). */
export default async function AgentPage({ params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const slug = await withRequestUser(async (tx) => {
    const [a] = await tx.select({ slug: agents.slug }).from(agents).where(eq(agents.id, id.data)).limit(1);
    return a?.slug ?? null;
  });
  if (!slug) notFound();
  redirect(`/skills?officer=${encodeURIComponent(slug)}`);
}
