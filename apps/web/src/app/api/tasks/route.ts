/** Tasks (queue rows: client × sub-agent × due). POST creates one, GET lists the user's tasks. */
import { z } from "zod";
import { clients, createTask, desc, eq, subagents, tasks } from "@orchesh/db";
import { auditAs } from "@/lib/audit";
import { assertConsent } from "@/lib/consent";
import { runErrorResponse } from "@/lib/runs";
import { withRequestUser } from "@/lib/session";

const zCreateTask = z.strictObject({
  clientId: z.uuid(),
  subagentId: z.uuid(),
  dueAt: z.union([z.iso.date(), z.iso.datetime({ offset: true })]).nullish(),
});

export async function POST(req: Request) {
  const p = zCreateTask.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: p.error.issues[0]?.message ?? "Invalid task." }, { status: 400 });
  const { clientId, subagentId, dueAt } = p.data;
  try {
    const task = await withRequestUser(async (tx, user) => {
      const t = await createTask(tx, { userId: user.id, clientId, subagentId, dueAt: dueAt ? new Date(dueAt) : null });
      await assertConsent(tx, clientId); // same refusal as the run (409); the throw rolls the task back
      await auditAs(tx, { userId: user.id, actor: "user" }, "task.create", t.id, `client ${clientId} · subagent ${subagentId}`);
      return t;
    });
    return Response.json({ task }, { status: 201 });
  } catch (e) {
    return runErrorResponse(e);
  }
}

export async function GET() {
  const rows = await withRequestUser((tx) =>
    tx.select({
      id: tasks.id, status: tasks.status, dueAt: tasks.dueAt, createdAt: tasks.createdAt,
      clientId: tasks.clientId, clientName: clients.displayName,
      subagentId: tasks.subagentId, subagentName: subagents.name,
    })
      .from(tasks)
      .innerJoin(clients, eq(clients.id, tasks.clientId))
      .innerJoin(subagents, eq(subagents.id, tasks.subagentId))
      .orderBy(desc(tasks.createdAt)),
  );
  // shortcut: no paging — upgrade: cursor on created_at when the queue grows past a few hundred tasks.
  return Response.json({ tasks: rows });
}
