import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { eq, subagents } from "@orchesh/db";
import { withRequestUser } from "@/lib/session";
import { pretty } from "@/lib/skill-change";
import { liveFiles } from "@/lib/skill-pages";
import { ChangeEditor } from "./ChangeEditor";

export const metadata: Metadata = { title: "Propose a change" };

/** B6.3: edit the live version's files → diff + AI summary → "Approve and sign" → new version (R8). */
export default async function ChangePage({ params }: { params: Promise<{ subagentId: string }> }) {
  const id = z.uuid().safeParse((await params).subagentId);
  if (!id.success) notFound();
  const data = await withRequestUser(async (tx) => {
    const [sub] = await tx.select({ id: subagents.id, name: subagents.name }).from(subagents).where(eq(subagents.id, id.data));
    if (!sub) return null;
    return { sub, live: await liveFiles(tx, sub.id) };
  });
  if (!data) notFound();
  const { sub, live } = data;

  return (
    <div className="flex max-w-5xl flex-col gap-6 p-6">
      <div className="flex flex-col gap-1">
        <Link href={`/skills/${sub.id}`} className="text-sm text-text-dim hover:underline">← {sub.name}</Link>
        <h1 className="text-xl font-semibold">Propose a change</h1>
        <p className="text-sm text-text-dim">
          Edit the files of the live version. You see the diff and a short summary before anything is saved; a new
          version exists only after you approve and sign it. Structure only: never type a client value here.
        </p>
      </div>
      {live ? (
        <ChangeEditor subagentId={sub.id} initial={pretty(live.files)} />
      ) : (
        <p className="text-sm text-text-dim">
          This sub-agent has no live version that passes its checks, so there is nothing to change.{" "}
          <Link href="/teach" className="text-purple-light underline underline-offset-2">Teach it</Link>
        </p>
      )}
    </div>
  );
}
